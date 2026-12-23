import { describe, expect, it } from "vitest";
import { DEMO_SPREAD_BPS } from "./config";
import {
  chainReceiptView,
  marketMinorFor,
  mergeReceipts,
  previewQuote,
  receiptOf,
  settledReceipts,
  refundPath,
  spreadStats,
  suggestions,
  type Market,
  type ReceiptView,
  type Transfer,
} from "./journey";

const m: Market = {
  price: 2_936_410_848_511n,
  decimals: 14,
  timestamp: 0,
  readAt: 0,
  source: "test",
};

describe("refusal suggestions", () => {
  it("works when no minimum is set", () => {
    const quoted = (marketMinorFor(100, m) * 9_940n) / 10_000n;
    const s = suggestions(61, quoted, 0n, 100, m);
    expect(s.limitBps).toBe(65);
    expect(s.minimumMinor).toBe((quoted / 100n) * 100n);
    expect(s.usdc).toBeGreaterThan(0);
  });

  it("raises the limit to the smallest 0.05% step that covers the spread", () => {
    expect(suggestions(60, 1n, 0n, 1, m).limitBps).toBe(60);
    expect(suggestions(61, 1n, 0n, 1, m).limitBps).toBe(65);
  });

  it("suggests an amount that meets the minimum at the same spread", () => {
    const quoted = (marketMinorFor(100, m) * 9_940n) / 10_000n;
    const minimum = 400_000n; // ฿4,000.00
    const s = suggestions(60, quoted, minimum, 100, m);
    expect(Number(marketMinorFor(s.usdc, m)) * (1 - 60 / 10_000)).toBeGreaterThanOrEqual(
      Number(minimum),
    );
    expect(Number(marketMinorFor(s.usdc - 0.1, m)) * (1 - 60 / 10_000)).toBeLessThan(
      Number(minimum),
    );
  });
});

describe("chain receipts", () => {
  const wire = {
    id: "7",
    usdcStroops: "20000000",
    marketMinor: "6773",
    quotedMinor: "6739",
    guaranteedMinor: "6671",
    maxSpreadBps: 100,
    paidMinor: "6739",
    deliveredMinor: "6739",
    spreadOpenBps: 51,
    basis: "Recipient" as const,
    finalizedAt: 1_796_732_669,
    recipient: "GDKFQQSTLGBFYJHQ7D7RIE4X4HE7HLWSAFJKVMNYGIMJAGSMTNNKSM2U",
    orderId: "preview-7-1796732000000" as string | null,
  };

  it("maps a contract receipt to the receipt view", () => {
    const r = chainReceiptView(wire);
    expect(r).toMatchObject({
      id: "#7",
      usdc: 2,
      floorMinor: 6671n,
      limitBps: 100,
      spreadPaidBps: 51,
      closedAt: 1_796_732_669_000,
      refunded: false,
    });
    expect(r.chain).toEqual({ id: "7", recipient: wire.recipient, txs: {} });
  });

  it("marks a receipt simulated when its payout order was simulated or missing", () => {
    expect(chainReceiptView(wire).simulated).toBe(true);
    expect(chainReceiptView({ ...wire, orderId: null }).simulated).toBe(true);
  });

  it("shows the tx of a USDC leg a Fystack wallet sent, and still counts the baht leg as simulated", () => {
    const hash = "f".repeat(64);
    const r = chainReceiptView({ ...wire, orderId: `fystack-${hash}` });
    expect(r.simulated).toBe(true);
    expect(r.settledTx).toBe(hash);
    expect(chainReceiptView(wire).settledTx).toBeNull();
  });

  it("marks an id it cannot vouch for as unverified, not simulated", () => {
    const r = chainReceiptView({ ...wire, orderId: "ord_01H8XGJWBWBAQ4ZP" });
    expect(r.simulated).toBe(false);
    expect(r.unverified).toBe(true);
    expect(chainReceiptView({ ...wire, orderId: "fystack-nothex" }).unverified).toBe(true);
    expect(chainReceiptView(wire).unverified).toBe(false);
  });

  it("keeps this session's copy of a payment the chain also lists, newest first", () => {
    const fromChain = chainReceiptView(wire);
    const older = chainReceiptView({ ...wire, id: "6", finalizedAt: wire.finalizedAt - 60 });
    const mine = { ...fromChain, chain: { ...fromChain.chain!, txs: { Finalized: "abc" } } };
    const preview = { ...fromChain, id: "A1B2C3", chain: null, closedAt: fromChain.closedAt + 1 };
    const merged = mergeReceipts([fromChain, older], [mine, preview]);
    expect(merged.map((r) => r.id)).toEqual(["A1B2C3", "#7", "#6"]);
    expect(merged[1]!.chain!.txs.Finalized).toBe("abc");
  });
});

describe("session receipts", () => {
  const base = {
    id: "A1B2C3",
    recipient: {
      scheme: "PromptPay",
      kind: "mobile",
      last4: "5678",
      holderName: null,
      country: "TH",
      currency: "THB",
    },
    usdc: 2,
    limitBps: 100,
    minimumMinor: 0n,
    marketMinor: 6773n,
    quotedMinor: 6739n,
    floorMinor: 6671n,
    spreadOpenBps: 51,
    scenario: "on-time",
    state: "Finalized",
    at: {},
    payWindowEndsAt: 0,
    paidMinor: 6739n,
    deliveredMinor: 6739n,
    basis: "Optimistic",
    compensationUsdc: null,
    mode: "preview",
    chain: null,
    progress: null,
    error: null,
  } as unknown as Transfer;

  it("is simulated until a payout partner order is recorded", () => {
    expect(receiptOf({ ...base, payoutOrderId: null }, 1).simulated).toBe(true);
    expect(receiptOf({ ...base, payoutOrderId: "preview-3-1" }, 1).simulated).toBe(true);
    const unknown = receiptOf({ ...base, payoutOrderId: "ord_01H8" }, 1);
    expect(unknown.simulated).toBe(false);
    expect(unknown.unverified).toBe(true);
  });
});

describe("refund path", () => {
  const funded = {
    scenario: "on-time",
    state: "Funded",
    at: {},
    payWindowEndsAt: 1000,
    error: null,
    progress: null,
  } as unknown as Transfer;

  it("stays off while a normal payout is in its window", () => {
    expect(refundPath(funded, 999)).toBe(false);
    expect(refundPath({ ...funded, state: "Paid" }, 2000)).toBe(false);
  });

  it("opens when the payout step fails or the window ends", () => {
    expect(refundPath({ ...funded, error: "no" }, 999)).toBe(true);
    expect(refundPath(funded, 1000)).toBe(true);
  });

  it("stays on while the reclaim runs and after it", () => {
    expect(refundPath({ ...funded, progress: "Returning" }, 1000)).toBe(true);
    expect(refundPath({ ...funded, state: "Refunded", at: { Refunded: 1500 } }, 2000)).toBe(true);
  });

  it("is always on for the failing-payout demo", () => {
    expect(refundPath({ ...funded, scenario: "payout-fails" }, 0)).toBe(true);
  });
});

describe("demo offer", () => {
  it("is the same every time: the market amount less the fixed demo spread", () => {
    const first = previewQuote(100, m, 0, 60);
    for (let i = 0; i < 20; i++)
      expect(previewQuote(100, m, 0, 60).quotedMinor).toBe(first.quotedMinor);
    expect(first.quotedMinor).toBe(
      (marketMinorFor(100, m) * (10_000n - DEMO_SPREAD_BPS)) / 10_000n,
    );
    expect(first.expiresAt).toBe(60_000);
  });
});

describe("spread statistics", () => {
  const wire = {
    id: "1",
    usdcStroops: "20000000",
    marketMinor: "10000",
    quotedMinor: "9950",
    guaranteedMinor: "9900",
    maxSpreadBps: 100,
    paidMinor: "9950",
    deliveredMinor: "9950",
    spreadOpenBps: 50,
    basis: "Recipient" as const,
    finalizedAt: 1_796_732_669,
    recipient: "GDKFQQSTLGBFYJHQ7D7RIE4X4HE7HLWSAFJKVMNYGIMJAGSMTNNKSM2U",
    orderId: "ord_real" as string | null,
  };

  // No partner is connected, so no order id is measured yet: build measured receipts directly.
  const asMeasured = (r: ReceiptView): ReceiptView => ({
    ...r,
    simulated: false,
    unverified: false,
  });

  it("averages only measured receipts, weighted by volume", () => {
    const measured = asMeasured(chainReceiptView(wire)); // 2 USDC, 50 bps
    const bigger = asMeasured(
      chainReceiptView({
        ...wire,
        id: "2",
        usdcStroops: "60000000",
        deliveredMinor: "9900",
      }),
    ); // 6 USDC, 100 bps
    const simulated = chainReceiptView({
      ...wire,
      id: "3",
      orderId: "preview-3-1",
      deliveredMinor: "9000",
    }); // 1000 bps, must not count
    const s = spreadStats([measured, bigger, simulated]);
    expect(s).toEqual({
      measured: 2,
      simulated: 1,
      unverified: 0,
      volume: 8,
      averageBps: Math.round((2 * 50 + 6 * 100) / 8),
    });
  });

  it("has no average when every receipt is simulated", () => {
    const s = spreadStats([
      chainReceiptView({ ...wire, orderId: "preview-1-1" }),
      chainReceiptView({ ...wire, id: "2", orderId: null }),
    ]);
    expect(s).toEqual({ measured: 0, simulated: 2, unverified: 0, volume: 0, averageBps: null });
  });

  it("keeps an unknown order id out of the average and counts it apart from simulated", () => {
    const measured = asMeasured(chainReceiptView(wire)); // 2 USDC, 50 bps
    const unknown = chainReceiptView({ ...wire, id: "4", deliveredMinor: "9000" }); // order "ord_real"
    expect(unknown.unverified).toBe(true);
    expect(spreadStats([measured, unknown])).toEqual({
      measured: 1,
      simulated: 0,
      unverified: 1,
      volume: 2,
      averageBps: 50,
    });
  });
});

describe("receipt of a finished payment", () => {
  const payment = (patch: Partial<Transfer>) =>
    receiptOf(
      {
        id: "A",
        usdc: 100,
        marketMinor: 330_000n,
        paidMinor: 328_000n,
        deliveredMinor: 328_000n,
        payoutOrderId: "preview-7",
        compensationUsdc: null,
        chain: null,
        recipient: {},
        ...patch,
      } as unknown as Transfer,
      0,
    );
  const dispute = { state: "Refunded", deliveredMinor: 100n } as const;

  it("shows a refunded dispute as a refund, not a delivery", () => {
    const r = payment(dispute);
    expect(r).toMatchObject({ refunded: true, deliveredMinor: null, spreadPaidBps: null });
    expect(settledReceipts([r])).toEqual([]);
    expect(spreadStats([r])).toEqual({
      measured: 0,
      simulated: 0,
      unverified: 0,
      volume: 0,
      averageBps: null,
    });
  });

  it("leaves an unpaid refund as it was", () => {
    const r = payment({ state: "Refunded", paidMinor: null, deliveredMinor: null });
    expect(r).toMatchObject({ refunded: true, paidMinor: null, spreadPaidBps: null });
  });

  it("keeps what arrived on resolved and delivered payments", () => {
    for (const state of ["Resolved", "Finalized"] as const) {
      const r = payment({ state });
      expect(r, state).toMatchObject({ refunded: false, deliveredMinor: 328_000n });
      expect(r.spreadPaidBps, state).toBe(61);
      expect(settledReceipts([r]), state).toHaveLength(1);
    }
  });
});
