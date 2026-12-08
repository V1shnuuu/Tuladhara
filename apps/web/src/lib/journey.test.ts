import { describe, expect, it } from "vitest";
import { chainReceiptView, marketMinorFor, mergeReceipts, suggestions, type Market } from "./journey";

const m: Market = { price: 2_936_410_848_511n, decimals: 14, timestamp: 0, readAt: 0, source: "test" };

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
    expect(Number(marketMinorFor(s.usdc, m)) * (1 - 60 / 10_000)).toBeGreaterThanOrEqual(Number(minimum));
    expect(Number(marketMinorFor(s.usdc - 0.1, m)) * (1 - 60 / 10_000)).toBeLessThan(Number(minimum));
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
  };

  it("maps a contract receipt to the receipt view", () => {
    const r = chainReceiptView(wire);
    expect(r).toMatchObject({ id: "#7", usdc: 2, floorMinor: 6671n, limitBps: 100, spreadPaidBps: 51, closedAt: 1_796_732_669_000, refunded: false });
    expect(r.chain).toEqual({ id: "7", recipient: wire.recipient, txs: {} });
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
