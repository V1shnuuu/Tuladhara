// The payout must go to the PromptPay account the sender chose (ADR-010).
// The contract stores only a Stellar address for the family, so when a payment
// is opened the sender commits to the QR: the public ledger holds
//   "qr:" + sha256(salt ":" qr)   (hex)
// and the salt stays with the sender. The payout request carries { qr, salt };
// the server recomputes the hash before it contacts the payout partner. The
// salt is what stops anyone brute-forcing a 10-digit phone number out of the
// public ledger. Pure and runtime-neutral: it runs in the browser and on the server.

export const COMMITMENT_PREFIX = "qr:";
/** A PromptPay QR is a few hundred characters; refuse anything absurd before hashing it. */
export const MAX_QR_LENGTH = 512;
const SALT = /^[0-9a-f]{32}$/;

export interface PayoutProof {
  qr: string;
  salt: string;
}

const hex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/** 16 random bytes as hex. */
export function newSalt(): string {
  return hex(crypto.getRandomValues(new Uint8Array(16)));
}

export async function qrCommitment(qr: string, salt: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}:${qr}`));
  return COMMITMENT_PREFIX + hex(new Uint8Array(digest));
}

export type ProofCheck = "ok" | "not-committed" | "mismatch";

/**
 * Check a payout request against the commitment recorded when the payment was
 * opened. "not-committed" means the payment predates the commitment (or was
 * opened without one): the caller decides whether that is acceptable.
 */
export async function checkPayoutProof(
  onChain: string,
  proof: PayoutProof | null,
): Promise<ProofCheck> {
  if (!onChain.startsWith(COMMITMENT_PREFIX)) return "not-committed";
  if (!proof || proof.qr.length > MAX_QR_LENGTH || !SALT.test(proof.salt)) return "mismatch";
  const expected = await qrCommitment(proof.qr, proof.salt);
  // Same length (both are "qr:" + 64 hex), so a plain scan cannot leak a prefix length worth caring about,
  // but compare without an early exit anyway.
  let diff = expected.length ^ onChain.length;
  for (let i = 0; i < expected.length; i++)
    diff |= expected.charCodeAt(i) ^ (onChain.charCodeAt(i) || 0);
  return diff === 0 ? "ok" : "mismatch";
}

/** Read the optional proof from an operator request body; "invalid" when it is present but malformed. */
export function parsePayoutProof(body: unknown): PayoutProof | null | "invalid" {
  const raw = (body as { proof?: unknown } | null)?.proof;
  if (raw === undefined) return null;
  const p = raw as { qr?: unknown; salt?: unknown };
  if (typeof p?.qr !== "string" || typeof p.salt !== "string") return "invalid";
  if (p.qr.length === 0 || p.qr.length > MAX_QR_LENGTH || !SALT.test(p.salt)) return "invalid";
  return { qr: p.qr, salt: p.salt };
}
