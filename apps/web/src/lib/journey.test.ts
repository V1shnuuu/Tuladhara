import { describe, expect, it } from "vitest";
import { marketMinorFor, suggestions, type Market } from "./journey";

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
