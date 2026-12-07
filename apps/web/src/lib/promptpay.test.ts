import { describe, expect, it } from "vitest";
import { buildPromptPay, crc16, parsePromptPay } from "./promptpay";

describe("PromptPay", () => {
  it("computes CRC-16/CCITT-FALSE", () => {
    expect(crc16("123456789")).toBe("29B1");
  });

  it("parses a payload it built", () => {
    const r = parsePromptPay(buildPromptPay("081-234-5678", "SOMCHAI J"));
    expect(r).toEqual({
      ok: true,
      recipient: { scheme: "PromptPay", kind: "mobile", last4: "5678", holderName: "SOMCHAI J", country: "TH", currency: "THB" },
    });
  });

  it("parses without a holder name", () => {
    const r = parsePromptPay(buildPromptPay("0812345678"));
    expect(r.ok && r.recipient.holderName).toBe(null);
  });

  it("rejects a corrupted checksum", () => {
    const good = buildPromptPay("0812345678");
    expect(parsePromptPay(good.slice(0, -1) + (good.endsWith("0") ? "1" : "0"))).toEqual({ ok: false, error: "invalid" });
  });

  it("rejects text that is not a payment code", () => {
    expect(parsePromptPay("hello world").ok).toBe(false);
  });

  it("flags another country as unsupported", () => {
    const body = "000201010211" + "2937" + "0016A000000677010111" + "01130066812345678" + "5303704" + "5802VN" + "6304";
    expect(parsePromptPay(body + crc16(body))).toEqual({ ok: false, error: "unsupported", country: "VN" });
  });
});
