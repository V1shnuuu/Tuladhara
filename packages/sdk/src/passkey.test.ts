import { scValToNative } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { derToLowS, p256PointFromSpki, passkeySignatureScVal } from "./index.js";

const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const big = (b: Uint8Array) => b.reduce((n, x) => (n << 8n) | BigInt(x), 0n);
const bytes32 = (n: bigint) =>
  Uint8Array.from({ length: 32 }, (_, i) => Number((n >> BigInt(8 * (31 - i))) & 0xffn));

/** DER-encode r, s as a browser's WebAuthn signature does (leading 0x00 when the high bit is set). */
function der(r: bigint, s: bigint): Uint8Array {
  const int = (n: bigint) => {
    let b = Array.from(bytes32(n));
    while (b.length > 1 && b[0] === 0 && (b[1]! & 0x80) === 0) b = b.slice(1);
    if (b[0]! & 0x80) b = [0, ...b];
    return [0x02, b.length, ...b];
  };
  const body = [...int(r), ...int(s)];
  return Uint8Array.from([0x30, body.length, ...body]);
}

describe("passkey signatures", () => {
  it("converts DER to raw r || s", () => {
    const r = 0x1234n;
    const s = 0xabcdn;
    const raw = derToLowS(der(r, s));
    expect(big(raw.subarray(0, 32))).toBe(r);
    expect(big(raw.subarray(32))).toBe(s);
  });

  it("puts s in the lower half, as Soroban requires", () => {
    const high = N - 5n;
    const raw = derToLowS(der(0xff00n << 240n, high));
    expect(big(raw.subarray(32))).toBe(5n);
    expect(big(raw.subarray(0, 32))).toBe(0xff00n << 240n);
  });

  it("reads the P-256 point out of a WebCrypto SubjectPublicKeyInfo", async () => {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
      "sign",
    ]);
    const spki = new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey));
    const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
    expect(p256PointFromSpki(spki)).toEqual(raw);
    expect(() => p256PointFromSpki(spki.subarray(0, 40))).toThrow();
  });

  it("encodes the wallet's Signature struct", () => {
    const v = passkeySignatureScVal({
      authenticatorData: new Uint8Array(37),
      clientDataJSON: new TextEncoder().encode("{}"),
      signature: new Uint8Array(64),
    });
    const native = scValToNative(v) as Record<string, Uint8Array>;
    expect(Object.keys(native)).toEqual(["authenticator_data", "client_data_json", "signature"]);
    expect(native.signature).toHaveLength(64);
  });
});
