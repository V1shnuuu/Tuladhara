import { describe, expect, it } from "vitest";
import { AMOUNT_ERROR, buildQuote, parseUsdc } from "./quote";

const market = {
  asset: "THB",
  price: "2934500000000",
  decimals: 14,
  timestamp: 1_799_999_900,
  readAt: 0,
  source: "CSOURCE",
};

describe("buildQuote", () => {
  it("is the same body, field for field and in order", () => {
    expect(JSON.stringify(buildQuote(100, market, 1_800_000_000_123))).toBe(
      '{"corridor":"USDC/THB","usdc":100,"oracleLocalMinor":"340774","oracleLocal":3407.74,' +
        '"oraclePrice":"2934500000000","oracleDecimals":14,"oracleTimestamp":1799999900,' +
        '"oracleAgeSecs":100,"maxOracleAgeSecs":600,"source":"CSOURCE",' +
        '"note":"Mid-market oracle amount. A Tuladhara transfer\'s spread is bounded against this on-chain."}',
    );
  });
});

describe("parseUsdc", () => {
  it("takes 100 when nothing is asked", () => {
    expect(parseUsdc(null)).toBe(100);
    expect(parseUsdc("0.01")).toBe(0.01);
    expect(parseUsdc("200")).toBe(200);
  });

  it.each(["", "abc", "0", "0.009", "-5", "200.01", "Infinity"])("refuses %j", (param) => {
    expect(parseUsdc(param)).toBeNull();
    expect(AMOUNT_ERROR).toBe("usdc must be between 0.01 and 200");
  });
});
