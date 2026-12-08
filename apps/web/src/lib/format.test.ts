import { describe, expect, it } from "vitest";
import { ago, formatPercent, formatThb, shortId } from "./format";

describe("format", () => {
  it("formats baht from satang with a true minus sign", () => {
    expect(formatThb(123_456n)).toBe("฿1,234.56");
    expect(formatThb(-50)).toBe("−฿0.50");
  });

  it("formats basis points as percent", () => {
    expect(formatPercent(65)).toBe("0.65%");
    expect(formatPercent(-5)).toBe("−0.05%");
  });

  it("never shows 60 s ago", () => {
    expect(ago(12.4)).toBe("12 s ago");
    expect(ago(-3)).toBe("0 s ago");
    expect(ago(59.6)).toBe("1 min ago");
    expect(ago(150)).toBe("3 min ago");
  });

  it("shortens ids", () => {
    expect(shortId("ABCDEF123456")).toBe("ABCD…3456");
  });
});
