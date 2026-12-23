import { promises, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FystackError, type FystackClient, type FystackConfig } from "./fystack";
import { payoutMemo, SettleRefused, settleWithFystack, type SettleDeps } from "./fystackPayout";

const HASH = "e".repeat(64);
const PARTNER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const ISSUER = "GCKIUCONGLAY7YQEBYMNQ67FR75CLUVWUTSEDT6XBMQCVBXDWV3CTUSD";
const TREASURY = "GDQP2KPQGKIHYJGXNUIYOMHARUARCA7DJT5FO2FFOOKY3B2WSQHG4W37";
const CONTRACT = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const OTHER_CONTRACT = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const CEILING = 2_000_000_000n;
const AMOUNT = 125_000_000n;
const MEMO = `tuladhara ${CONTRACT.slice(-6)} 7`;

const cfg = { partner: PARTNER, assetCode: "USDC", assetIssuer: ISSUER } as FystackConfig;
const cfgTreasury = { ...cfg, treasury: TREASURY } as FystackConfig;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "payouts-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function client(over: Partial<FystackClient> = {}): FystackClient {
  return {
    login: vi.fn(async () => {}),
    sendUsdc: vi.fn(async () => ({ id: "t1", status: "signing" })),
    get: vi.fn(),
    waitConfirmed: vi.fn(async () => ({ id: "t1", status: "confirmed", txHash: HASH })),
    ...over,
  };
}

interface Ledger {
  tx?: Record<string, unknown>;
  op?: Record<string, unknown>;
  ops?: Record<string, unknown>[];
  txOk?: boolean;
}

/** A fake Horizon: one transaction plus its operations, each overridable. */
function horizon(l: Ledger = {}) {
  const tx = { successful: true, memo_type: "text", memo: MEMO, ...l.tx };
  const op = {
    type: "payment",
    from: TREASURY,
    to: PARTNER,
    asset_code: "USDC",
    asset_issuer: ISSUER,
    amount: "12.5000000",
    ...l.op,
  };
  return vi.fn(async (url: string) => {
    if (l.txOk === false) return new Response("{}", { status: 404 });
    const body = url.endsWith("/operations") ? { _embedded: { records: l.ops ?? [op] } } : tx;
    return new Response(JSON.stringify(body));
  }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

const deps = (over: Partial<SettleDeps> = {}): SettleDeps => ({
  network: "Stellar testnet",
  contract: CONTRACT,
  journalDir: dir,
  client: client(),
  fetch: horizon(),
  ...over,
});

const settle = (id = 7n, amount = AMOUNT, d: SettleDeps = deps(), c = cfg) =>
  settleWithFystack(c, id, amount, CEILING, d);

const journal = () => readdirSync(dir).filter((f) => f.endsWith(".json"));

describe("payoutMemo", () => {
  it("uses the contract tail and the payment id", () => {
    expect(payoutMemo(CONTRACT, 7n)).toBe(MEMO);
  });
  it("refuses a memo over 28 bytes", () => {
    expect(() => payoutMemo(CONTRACT, 10n ** 12n)).toThrow(SettleRefused);
    expect(() => payoutMemo(CONTRACT, 10n ** 10n)).not.toThrow();
  });
});

describe("settleWithFystack", () => {
  it("sends the exact amount and memo, checks Horizon and returns the order id", async () => {
    const c = client();
    const id = await settle(7n, AMOUNT, deps({ client: c }), cfgTreasury);
    expect(id).toBe(`fystack-${HASH}`);
    expect(c.sendUsdc).toHaveBeenCalledWith("12.5000000", MEMO);
    const entry = JSON.parse(readFileSync(path.join(dir, journal()[0]!), "utf8"));
    expect(entry).toMatchObject({
      network: "Stellar testnet",
      contract: CONTRACT,
      paymentId: "7",
      usdcStroops: "125000000",
      destination: PARTNER,
      state: "settled",
      walletTxId: "t1",
      hash: HASH,
    });
  });

  it("returns the same order id for a second call and sends once", async () => {
    const c = client();
    const d = deps({ client: c });
    const a = await settle(7n, AMOUNT, d);
    const b = await settle(7n, AMOUNT, d);
    expect(b).toBe(a);
    expect(c.sendUsdc).toHaveBeenCalledTimes(1);
  });

  it("does not resend a settled payout after a restart", async () => {
    await settle();
    const c = client();
    const id = await settle(7n, AMOUNT, deps({ client: c }));
    expect(id).toBe(`fystack-${HASH}`);
    expect(c.sendUsdc).not.toHaveBeenCalled();
  });

  it("does not trust a settled entry the ledger no longer confirms", async () => {
    await settle();
    await expect(
      settle(7n, AMOUNT, deps({ fetch: horizon({ tx: { successful: false } }) })),
    ).rejects.toMatchObject({ status: 502 });
  });

  it("refuses a settled payout asked again with another amount", async () => {
    await settle();
    const c = client();
    await expect(settle(7n, AMOUNT + 1n, deps({ client: c }))).rejects.toMatchObject({
      status: 409,
    });
    expect(c.sendUsdc).not.toHaveBeenCalled();
  });

  it.each(["sending", "sent"] as const)(
    "never resends a %s entry after a restart",
    async (state) => {
      await settle();
      const file = path.join(dir, journal()[0]!);
      const e = JSON.parse(readFileSync(file, "utf8"));
      writeFileSync(file, JSON.stringify({ ...e, state }));
      const c = client();
      await expect(settle(7n, AMOUNT, deps({ client: c }))).rejects.toMatchObject({ status: 409 });
      expect(c.sendUsdc).not.toHaveBeenCalled();
    },
  );

  it("blocks on a corrupt journal file", async () => {
    await settle();
    writeFileSync(path.join(dir, journal()[0]!), "{not json");
    const c = client();
    await expect(settle(7n, AMOUNT, deps({ client: c }))).rejects.toMatchObject({ status: 409 });
    expect(c.sendUsdc).not.toHaveBeenCalled();
  });

  it("leaves no claim when the login fails, and can be retried", async () => {
    const down = client({
      login: vi.fn(async () => {
        throw new FystackError("UNREACHABLE", "down", 0);
      }),
    });
    await expect(settle(7n, AMOUNT, deps({ client: down }))).rejects.toMatchObject({ status: 502 });
    expect(down.sendUsdc).not.toHaveBeenCalled();
    expect(journal()).toHaveLength(0);
    await expect(settle()).resolves.toContain("fystack-");
  });

  it("stays blocked after a lost reply from the wallet", async () => {
    const lost = client({
      sendUsdc: vi.fn(async () => {
        throw new FystackError("UNREACHABLE", "down", 0);
      }),
    });
    await expect(settle(7n, AMOUNT, deps({ client: lost }))).rejects.toMatchObject({ status: 502 });
    const c = client();
    await expect(settle(7n, AMOUNT, deps({ client: c }))).rejects.toMatchObject({ status: 409 });
    expect(c.sendUsdc).not.toHaveBeenCalled();
  });

  it("stays blocked after a timeout", async () => {
    const slow = client({
      waitConfirmed: vi.fn(async () => {
        throw new FystackError("TIMEOUT", "slow", 0);
      }),
    });
    await expect(settle(7n, AMOUNT, deps({ client: slow }))).rejects.toMatchObject({ status: 502 });
    const c = client();
    await expect(settle(7n, AMOUNT, deps({ client: c }))).rejects.toMatchObject({ status: 409 });
    expect(c.sendUsdc).not.toHaveBeenCalled();
  });

  it("stays blocked when the wallet reports no hash", async () => {
    const noHash = client({
      waitConfirmed: vi.fn(async () => ({ id: "t1", status: "confirmed" })),
    });
    await expect(settle(7n, AMOUNT, deps({ client: noHash }))).rejects.toMatchObject({
      status: 502,
    });
    await expect(settle()).rejects.toMatchObject({ status: 409 });
  });

  it("sends once for two concurrent calls", async () => {
    const c = client();
    const d = deps({ client: c });
    const results = await Promise.allSettled([settle(7n, AMOUNT, d), settle(7n, AMOUNT, d)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(c.sendUsdc).toHaveBeenCalledTimes(1);
  });

  describe("a journal rename that fails", () => {
    afterEach(() => vi.restoreAllMocks());
    const failure = (code: string) => Object.assign(new Error(code), { code });
    const state = () => JSON.parse(readFileSync(path.join(dir, journal()[0]!), "utf8")).state;

    it.each(["EPERM", "EACCES", "EBUSY"])(
      "is retried after %s without sending again",
      async (code) => {
        const rename = vi.spyOn(promises, "rename").mockRejectedValueOnce(failure(code));
        const c = client();
        await expect(settle(7n, AMOUNT, deps({ client: c }))).resolves.toBe(`fystack-${HASH}`);
        expect(c.sendUsdc).toHaveBeenCalledTimes(1);
        expect(rename).toHaveBeenCalledTimes(3); // the failure, its retry, then "settled"
        expect(state()).toBe("settled");
      },
    );

    it("blocks the payout when it keeps failing, after one send", async () => {
      const rename = vi.spyOn(promises, "rename").mockRejectedValue(failure("EPERM"));
      const c = client();
      await expect(settle(7n, AMOUNT, deps({ client: c }))).rejects.toMatchObject({ status: 502 });
      expect(c.sendUsdc).toHaveBeenCalledTimes(1);
      expect(rename).toHaveBeenCalledTimes(5);
      vi.restoreAllMocks();
      expect(state()).toBe("sending");
      const again = client();
      await expect(settle(7n, AMOUNT, deps({ client: again }))).rejects.toMatchObject({
        status: 409,
      });
      expect(again.sendUsdc).not.toHaveBeenCalled();
    });

    it("is not retried for another error", async () => {
      const rename = vi.spyOn(promises, "rename").mockRejectedValue(failure("ENOSPC"));
      await expect(settle()).rejects.toMatchObject({ status: 502 });
      expect(rename).toHaveBeenCalledTimes(1);
    });
  });

  it("treats the same payment id under another contract as a separate payment", async () => {
    const c = client();
    await settle(7n, AMOUNT, deps({ client: c }));
    const memo = `tuladhara ${OTHER_CONTRACT.slice(-6)} 7`;
    await settle(
      7n,
      AMOUNT,
      deps({ client: c, contract: OTHER_CONTRACT, fetch: horizon({ tx: { memo } }) }),
    );
    expect(c.sendUsdc).toHaveBeenCalledTimes(2);
    expect(journal()).toHaveLength(2);
  });

  it("sends nothing when the journal cannot be written", async () => {
    const blocker = path.join(dir, "file");
    writeFileSync(blocker, "x");
    const c = client();
    await expect(
      settle(7n, AMOUNT, deps({ client: c, journalDir: path.join(blocker, "sub") })),
    ).rejects.toBeInstanceOf(SettleRefused);
    expect(c.sendUsdc).not.toHaveBeenCalled();
  });

  it("creates a missing journal directory", async () => {
    const nested = path.join(dir, "a", "b");
    await settle(7n, AMOUNT, deps({ journalDir: nested }));
    expect(readdirSync(nested)).toHaveLength(1);
  });

  it("refuses over-ceiling and zero amounts without a claim", async () => {
    const c = client();
    await expect(settle(1n, CEILING + 1n, deps({ client: c }))).rejects.toBeInstanceOf(
      SettleRefused,
    );
    await expect(settle(1n, 0n, deps({ client: c }))).rejects.toBeInstanceOf(SettleRefused);
    expect(c.login).not.toHaveBeenCalled();
    expect(c.sendUsdc).not.toHaveBeenCalled();
    expect(journal()).toHaveLength(0);
  });

  it("refuses an oversized memo without a claim", async () => {
    const c = client();
    await expect(settle(10n ** 12n, AMOUNT, deps({ client: c }))).rejects.toBeInstanceOf(
      SettleRefused,
    );
    expect(c.sendUsdc).not.toHaveBeenCalled();
    expect(journal()).toHaveLength(0);
  });

  describe("ledger check", () => {
    const cases: [string, Ledger, FystackConfig][] = [
      ["unsuccessful", { tx: { successful: false } }, cfg],
      ["not found", { txOk: false }, cfg],
      ["wrong memo", { tx: { memo: "tuladhara ZZZZZZ 7" } }, cfg],
      ["memo not text", { tx: { memo_type: "id" } }, cfg],
      ["wrong destination", { op: { to: TREASURY } }, cfg],
      ["wrong asset code", { op: { asset_code: "EURC" } }, cfg],
      ["wrong issuer", { op: { asset_issuer: TREASURY } }, cfg],
      ["wrong amount", { op: { amount: "12.5000001" } }, cfg],
      ["not a payment", { op: { type: "path_payment_strict_send" } }, cfg],
      ["wrong source", { op: { from: PARTNER } }, cfgTreasury],
      ["extra operation", { ops: [{}, {}] }, cfg],
      ["no operation", { ops: [] }, cfg],
    ];
    it.each(cases)("refuses: %s", async (_name, ledger, c) => {
      const base = {
        type: "payment",
        from: TREASURY,
        to: PARTNER,
        asset_code: "USDC",
        asset_issuer: ISSUER,
        amount: "12.5000000",
      };
      const ops = ledger.ops?.map(() => base);
      await expect(
        settle(7n, AMOUNT, deps({ fetch: horizon({ ...ledger, ...(ops ? { ops } : {}) }) }), c),
      ).rejects.toMatchObject({ status: 502 });
    });

    it("skips the source check when no treasury is configured", async () => {
      await expect(
        settle(7n, AMOUNT, deps({ fetch: horizon({ op: { from: PARTNER } }) })),
      ).resolves.toContain("fystack-");
    });
  });
});
