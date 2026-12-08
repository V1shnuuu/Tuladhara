import { describe, expect, it } from "vitest";
import { ago, formatDate, formatPercent, formatThb, formatTime, shortId } from "./format";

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
    expect(ago(59.6 * 60)).toBe("1 h ago");
    expect(ago(5 * 3600 + 100)).toBe("5 h ago");
    expect(ago(23.6 * 3600)).toBe("1 day ago");
    expect(ago(3 * 86_400)).toBe("3 days ago");
  });

  it("shortens ids", () => {
    expect(shortId("ABCDEF123456")).toBe("ABCD…3456");
  });
});

describe("dates", () => {
  const at = Date.UTC(2026, 11, 8, 12, 38, 5);

  it("names the zone so a receipt reads the same anywhere", () => {
    expect(formatDate(at, "UTC")).toBe("8 Dec 2026, 12:38 UTC");
    expect(formatDate(at, "Asia/Kolkata")).toBe("8 Dec 2026, 18:08 GMT+5:30");
  });

  it("puts timeline times in the same zone", () => {
    expect(formatTime(at, "Asia/Kolkata")).toBe("18:08:05");
  });
});
