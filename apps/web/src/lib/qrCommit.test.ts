import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildPromptPay } from "./promptpay";
import { checkPayoutProof, newSalt, parsePayoutProof, qrCommitment } from "./qrCommit";

const qr = buildPromptPay("081-234-5678", "SOMCHAI J");
const salt = "00112233445566778899aabbccddeeff";

describe("QR commitment", () => {
  it("is sha256 of salt, a colon, and the QR, computed independently", async () => {
    const expected = "qr:" + createHash("sha256").update(`${salt}:${qr}`).digest("hex");
    expect(await qrCommitment(qr, salt)).toBe(expected);
  });

  it("makes a fresh 32-hex-digit salt each time", () => {
    const a = newSalt();
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(newSalt()).not.toBe(a);
  });

  it("accepts the QR and salt it was made from", async () => {
    expect(await checkPayoutProof(await qrCommitment(qr, salt), { qr, salt })).toBe("ok");
  });

  it("refuses another QR, so a payout cannot be redirected", async () => {
    const onChain = await qrCommitment(qr, salt);
    const attacker = buildPromptPay("089-999-0000", "ATTACKER");
    expect(await checkPayoutProof(onChain, { qr: attacker, salt })).toBe("mismatch");
  });

  it("refuses another salt, a missing proof, and a malformed salt", async () => {
    const onChain = await qrCommitment(qr, salt);
    expect(await checkPayoutProof(onChain, { qr, salt: "ffeeddccbbaa99887766554433221100" })).toBe(
      "mismatch",
    );
    expect(await checkPayoutProof(onChain, null)).toBe("mismatch");
    expect(await checkPayoutProof(onChain, { qr, salt: "not hex" })).toBe("mismatch");
  });

  it("reports a payment opened without a commitment", async () => {
    expect(await checkPayoutProof("preview-ABC123", { qr, salt })).toBe("not-committed");
  });
});

describe("reading a payout proof from a request", () => {
  it("has none when the request carries none", () => {
    expect(parsePayoutProof({ action: "payout", id: "1" })).toBeNull();
  });

  it("reads a well-formed proof", () => {
    expect(parsePayoutProof({ proof: { qr, salt } })).toEqual({ qr, salt });
  });

  it("rejects a malformed or oversized proof", () => {
    expect(parsePayoutProof({ proof: { qr: 1, salt } })).toBe("invalid");
    expect(parsePayoutProof({ proof: { qr: "", salt } })).toBe("invalid");
    expect(parsePayoutProof({ proof: { qr, salt: "short" } })).toBe("invalid");
    expect(parsePayoutProof({ proof: { qr: "x".repeat(513), salt } })).toBe("invalid");
    expect(parsePayoutProof({ proof: "text" })).toBe("invalid");
  });
});
