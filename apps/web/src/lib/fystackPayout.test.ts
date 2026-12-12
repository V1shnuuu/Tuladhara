import { beforeEach, describe, expect, it, vi } from "vitest";
import { FystackError, type FystackClient, type FystackConfig } from "./fystack";
import { resetSettleGuard, SettleRefused, settleWithFystack } from "./fystackPayout";

const HASH = "e".repeat(64);
const cfg = {} as FystackConfig;
const CEILING = 2_000_000_000n;

function client(over: Partial<FystackClient> = {}): FystackClient {
  return {
    sendUsdc: vi.fn(async () => ({ id: "t1", status: "signing" })),
    get: vi.fn(),
    waitConfirmed: vi.fn(async () => ({ id: "t1", status: "confirmed", txHash: HASH })),
    ...over,
  };
}

const horizon = (successful: boolean, ok = true) =>
  vi.fn(
    async () => new Response(JSON.stringify({ successful }), { status: ok ? 200 : 404 }),
  ) as unknown as typeof fetch;

beforeEach(() => resetSettleGuard());

describe("settleWithFystack", () => {
  it("sends the escrowed amount, waits, checks Horizon and returns the order id", async () => {
    const c = client();
    const id = await settleWithFystack(cfg, 7n, 125_000_000n, CEILING, {
      client: c,
      fetch: horizon(true),
    });
    expect(id).toBe(`fystack-${HASH}`);
    expect(c.sendUsdc).toHaveBeenCalledWith("12.5000000", "tuladhara 7");
  });

  it("refuses an amount over the ceiling without sending anything", async () => {
    const c = client();
    await expect(
      settleWithFystack(cfg, 1n, CEILING + 1n, CEILING, { client: c, fetch: horizon(true) }),
    ).rejects.toBeInstanceOf(SettleRefused);
    expect(c.sendUsdc).not.toHaveBeenCalled();
  });

  it("refuses a zero amount", async () => {
    const c = client();
    await expect(
      settleWithFystack(cfg, 1n, 0n, CEILING, { client: c, fetch: horizon(true) }),
    ).rejects.toBeInstanceOf(SettleRefused);
    expect(c.sendUsdc).not.toHaveBeenCalled();
  });

  it("starts one send per payment id", async () => {
    const c = client();
    const deps = { client: c, fetch: horizon(true) };
    await settleWithFystack(cfg, 2n, 10n, CEILING, deps);
    await expect(settleWithFystack(cfg, 2n, 10n, CEILING, deps)).rejects.toMatchObject({
      status: 409,
    });
    expect(c.sendUsdc).toHaveBeenCalledTimes(1);
  });

  it("allows a retry when the wallet refused before sending", async () => {
    const failing = client({
      sendUsdc: vi.fn(async () => {
        throw new FystackError("UNREACHABLE", "down", 0);
      }),
    });
    await expect(
      settleWithFystack(cfg, 3n, 10n, CEILING, { client: failing, fetch: horizon(true) }),
    ).rejects.toMatchObject({ status: 502 });
    const ok = client();
    await expect(
      settleWithFystack(cfg, 3n, 10n, CEILING, { client: ok, fetch: horizon(true) }),
    ).resolves.toContain("fystack-");
  });

  it("blocks a retry once USDC may have left, so it cannot pay twice", async () => {
    const timeout = client({
      waitConfirmed: vi.fn(async () => {
        throw new FystackError("TIMEOUT", "slow", 0);
      }),
    });
    await expect(
      settleWithFystack(cfg, 4n, 10n, CEILING, { client: timeout, fetch: horizon(true) }),
    ).rejects.toMatchObject({ status: 502 });
    await expect(
      settleWithFystack(cfg, 4n, 10n, CEILING, { client: client(), fetch: horizon(true) }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("refuses when the wallet reports no transaction hash", async () => {
    const c = client({
      waitConfirmed: vi.fn(async () => ({ id: "t1", status: "confirmed" })),
    });
    await expect(
      settleWithFystack(cfg, 5n, 10n, CEILING, { client: c, fetch: horizon(true) }),
    ).rejects.toMatchObject({ status: 502 });
  });

  it("refuses when Horizon does not show the transaction as successful", async () => {
    await expect(
      settleWithFystack(cfg, 6n, 10n, CEILING, { client: client(), fetch: horizon(false) }),
    ).rejects.toMatchObject({ status: 502 });
    await expect(
      settleWithFystack(cfg, 8n, 10n, CEILING, { client: client(), fetch: horizon(true, false) }),
    ).rejects.toMatchObject({ status: 502 });
  });
});
