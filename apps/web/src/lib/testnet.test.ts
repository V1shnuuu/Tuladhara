import type { RemittanceView } from "@tuladhara/sdk";
import { describe, expect, it, vi } from "vitest";
import { barHeights, nextStep, refundPath, syncFromChain, type Transfer } from "./journey";
import { once, retryPayment, type ChainSteps } from "./testnet";

const future = () => BigInt(Math.floor(Date.now() / 1000) + 3600);

function record(patch: Partial<RemittanceView>): RemittanceView {
  return {
    state: "Funded",
    escrow: "CESCROW",
    opened_at: 1000n,
    pay_deadline: future(),
    challenge_deadline: 0n,
    closed_at: 0n,
    gaian_order_id: null,
    paid_local_minor: 0n,
    delivered_local_minor: 0n,
    ...patch,
  } as RemittanceView;
}

const paidOnChain = {
  gaian_order_id: "preview-7",
  paid_local_minor: 330_000n,
  challenge_deadline: 100_000n,
};

function transfer(patch: Partial<Transfer> = {}): Transfer {
  return {
    scenario: "on-time",
    state: "EscrowReady",
    at: { Opened: 5 },
    payWindowEndsAt: 0,
    quotedMinor: 330_000n,
    paidMinor: null,
    payoutSalt: null,
    recipient: {},
    chain: { id: 7n, escrow: null, txs: { Opened: "h1" }, sender: "G", recipient: "G2" },
    error: "lost",
    ...patch,
  } as unknown as Transfer;
}

/** Chain and server stand-ins: nothing here touches a network. */
function stub(r: RemittanceView) {
  const calls: string[] = [];
  let t = transfer();
  const io: ChainSteps = {
    read: async () => r,
    operator: async (action) => {
      calls.push(action);
      return { hash: `h-${action}` };
    },
    sender: () => ({
      ask: "",
      fund: async () => {
        calls.push("fund");
        return { hash: "h-fund" };
      },
    }),
    progress: (text) => {
      t = { ...t, progress: text, error: null };
    },
    reach: (state, hash, patch) => {
      const txs = { ...t.chain!.txs, [state]: hash };
      t = { ...t, ...patch, state, progress: null, chain: { ...t.chain!, ...patch?.chain, txs } };
    },
    update: (patch) => {
      t = { ...t, ...patch };
    },
    current: () => true,
  };
  return { io, calls, now: () => t };
}

describe("next testnet step", () => {
  it("follows the state", () => {
    const at = (state: Transfer["state"]) => nextStep(state, "on-time", 1000, 999);
    expect(at("Opened")).toBe("attach");
    expect(at("EscrowReady")).toBe("fund");
    expect(at("Funded")).toBe("payout");
    expect(at("Delivered")).toBe("finalize");
    for (const s of ["Paid", "Disputed", "Finalized", "Resolved", "Refunded"] as const)
      expect(at(s), s).toBeNull();
  });

  it("does not pay after the window, or in the failing-payout demo", () => {
    expect(nextStep("Funded", "on-time", 1000, 1001)).toBeNull();
    expect(nextStep("Funded", "payout-fails", 1000, 999)).toBeNull();
  });
});

describe("try again", () => {
  const run = async (r: RemittanceView, t = transfer()) => {
    const s = stub(r);
    await retryPayment(t, s.io);
    return s;
  };

  it("does not fund again when the funding answer was lost", async () => {
    const { calls, now } = await run(record({ state: "Funded" }));
    expect(calls).toEqual(["payout"]);
    expect(now().state).toBe("Paid");
    expect(now().progress).toBeNull();
    expect(now().chain).toMatchObject({
      escrow: "CESCROW",
      txs: { Opened: "h1", Paid: "h-payout" },
    });
    expect(now().chain!.txs.Funded).toBeUndefined();
  });

  it("only syncs when the payout had landed", async () => {
    const { calls, now } = await run(record({ state: "Paid", ...paidOnChain }));
    expect(calls).toEqual([]);
    expect(now()).toMatchObject({ state: "Paid", paidMinor: 330_000n, progress: null });
    expect(now().payoutOrderId).toBe("preview-7");
    expect(now().chain!.txs).toEqual({ Opened: "h1" });
  });

  it("runs every remaining step from Opened and from EscrowReady", async () => {
    expect((await run(record({ state: "Opened", pay_deadline: 0n }))).calls).toEqual([
      "attach",
      "fund",
      "payout",
    ]);
    expect((await run(record({ state: "EscrowReady", pay_deadline: 0n }))).calls).toEqual([
      "fund",
      "payout",
    ]);
  });

  it("finalizes a delivered payment and nothing else", async () => {
    const r = record({ state: "Delivered", ...paidOnChain, delivered_local_minor: 330_000n });
    expect((await run(r)).calls).toEqual(["finalize"]);
  });

  it("runs nothing for states that wait on someone else", async () => {
    for (const state of ["Disputed", "Finalized", "Resolved", "Refunded"] as const)
      expect((await run(record({ state, ...paidOnChain }))).calls, state).toEqual([]);
    expect((await run(record({ pay_deadline: 1n }))).calls).toEqual([]);
    expect((await run(record({}), transfer({ scenario: "payout-fails" }))).calls).toEqual([]);
  });

  it("runs no step when the chain cannot be read", async () => {
    const s = stub(record({}));
    s.io.read = async () => {
      throw new Error("rpc down");
    };
    await expect(retryPayment(transfer(), s.io)).rejects.toThrow("rpc down");
    expect(s.calls).toEqual([]);
  });

  it("stops if a newer transfer replaced this one while reading", async () => {
    const s = stub(record({}));
    s.io.current = () => false;
    await retryPayment(transfer(), s.io);
    expect(s.calls).toEqual([]);
  });

  it("runs once for a double click", async () => {
    const lock = { current: null };
    const fn = vi.fn(async () => undefined);
    await Promise.all([once(lock, 1, fn), once(lock, 1, fn)]);
    expect(fn).toHaveBeenCalledTimes(1);
    await once(lock, 1, fn);
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

describe("sync from chain", () => {
  const sync = (r: RemittanceView) => syncFromChain(transfer(), r, 9_000_000_000_000);

  it("takes chain times, keeps known ones and fills gaps from the next step", () => {
    const { at, payWindowEndsAt } = sync(
      record({ state: "Paid", pay_deadline: 10_000n, ...paidOnChain }),
    );
    expect(at).toEqual({
      Opened: 5,
      EscrowReady: 6_400_000,
      Funded: 6_400_000,
      Paid: 13_600_000,
    });
    expect(payWindowEndsAt).toBe(10_000_000);
  });

  it("tells a confirmed payment from one settled without the family", () => {
    const closed = { state: "Finalized", closed_at: 200_000n, ...paidOnChain } as const;
    expect(sync(record({ ...closed, delivered_local_minor: 329_000n }))).toMatchObject({
      basis: "Recipient",
      deliveredMinor: 329_000n,
    });
    const silent = sync(record(closed));
    expect(silent).toMatchObject({ basis: "Optimistic", deliveredMinor: 330_000n });
    expect(silent.at!.Delivered).toBeUndefined();
    expect(silent.at!.Finalized).toBe(200_000_000);
  });

  it("keeps a reported zero in a dispute, and no payout for an unpaid refund", () => {
    expect(sync(record({ state: "Disputed", ...paidOnChain })).deliveredMinor).toBe(0n);
    const refunded = sync(record({ state: "Refunded", closed_at: 20n }));
    expect(refunded).toMatchObject({ paidMinor: null, deliveredMinor: null });
    expect(refunded.at!.Paid).toBeUndefined();
  });
});

describe("a dispute nobody reviewed", () => {
  it("is not shown as a payout that took too long", () => {
    const r = record({ state: "Refunded", closed_at: 900_000n, ...paidOnChain });
    const t = transfer({ state: "Disputed", at: { Disputed: 7 } });
    const synced = { ...t, ...syncFromChain(t, r, 9_000_000_000_000) };
    expect(synced.at).toMatchObject({ Disputed: 7, Refunded: 900_000_000 });
    expect(refundPath(synced, 9_000_000_000_000)).toBe(false);
  });
});

describe("board bars", () => {
  it("scales to at least 100 bps", () => {
    expect(barHeights([0, 50, -100])).toEqual([0.04, 0.5, 1]);
  });

  it("caps the scale so one extreme receipt does not flatten the rest", () => {
    expect(barHeights([60, 150, 9000])).toEqual([0.2, 0.5, 1]);
  });
});
