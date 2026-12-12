import { describe, expect, it } from "vitest";
import { DEMO_SPREAD_BPS } from "./config";
import {
  chainReceiptView,
  marketMinorFor,
  mergeReceipts,
  previewQuote,
  receiptOf,
  spreadStats,
  suggestions,
  type Market,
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

  it("does not mark a receipt simulated when a payout partner order backs it", () => {
    expect(chainReceiptView({ ...wire, orderId: "ord_01H8XGJWBWBAQ4ZP" }).simulated).toBe(false);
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
    expect(receiptOf({ ...base, payoutOrderId: "ord_01H8" }, 1).simulated).toBe(false);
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

  it("averages only receipts backed by a payout partner order, weighted by volume", () => {
    const measured = chainReceiptView(wire); // 2 USDC, 50 bps
    const bigger = chainReceiptView({
      ...wire,
      id: "2",
      usdcStroops: "60000000",
      deliveredMinor: "9900",
    }); // 6 USDC, 100 bps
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
      volume: 8,
      averageBps: Math.round((2 * 50 + 6 * 100) / 8),
    });
  });

  it("has no average when every receipt is simulated", () => {
    const s = spreadStats([
      chainReceiptView({ ...wire, orderId: "preview-1-1" }),
      chainReceiptView({ ...wire, id: "2", orderId: null }),
    ]);
    expect(s).toEqual({ measured: 0, simulated: 2, volume: 0, averageBps: null });
  });
});
