import { describe, expect, it } from "vitest";
import { buildPromptPay, crc16, parsePromptPay } from "./promptpay";

describe("PromptPay", () => {
  it("computes CRC-16/CCITT-FALSE", () => {
    expect(crc16("123456789")).toBe("29B1");
  });

  it("parses a payload it built", () => {
    const code = buildPromptPay("081-234-5678", "SOMCHAI J");
    const r = parsePromptPay(code);
    expect(r).toEqual({
      ok: true,
      recipient: {
        scheme: "PromptPay",
        kind: "mobile",
        last4: "5678",
        holderName: "SOMCHAI J",
        country: "TH",
        currency: "THB",
        qr: code,
      },
    });
  });

  it("parses without a holder name", () => {
    const r = parsePromptPay(buildPromptPay("0812345678"));
    expect(r.ok && r.recipient.holderName).toBe(null);
  });

  it("rejects a corrupted checksum", () => {
    const good = buildPromptPay("0812345678");
    expect(parsePromptPay(good.slice(0, -1) + (good.endsWith("0") ? "1" : "0"))).toEqual({
      ok: false,
      error: "invalid",
    });
  });

  it("rejects text that is not a payment code", () => {
    expect(parsePromptPay("hello world").ok).toBe(false);
  });

  it("flags another country as unsupported", () => {
    const body =
      "000201010211" +
      "2937" +
      "0016A000000677010111" +
      "01130066812345678" +
      "5303704" +
      "5802VN" +
      "6304";
    expect(parsePromptPay(body + crc16(body))).toEqual({
      ok: false,
      error: "unsupported",
      country: "VN",
    });
  });
});

describe("PromptPay checksum position", () => {
  it("parses a valid code whose own checksum is 6304", () => {
    const code = buildPromptPay("0812345678", "N27314");
    expect(code.endsWith("63046304")).toBe(true);
    expect(parsePromptPay(code)).toMatchObject({
      ok: true,
      recipient: { holderName: "N27314", last4: "5678" },
    });
  });

  it("rejects a negative TLV length", () => {
    const body = "000201" + "29-1" + "6304";
    expect(parsePromptPay(body.padEnd(16, "0") + crc16(body)).ok).toBe(false);
  });
});
