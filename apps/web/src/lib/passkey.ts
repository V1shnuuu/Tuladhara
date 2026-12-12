// Passkey wallet in the browser (ADR-007): create a passkey, have the operator
// deploy a wallet contract for it, and sign remittance calls with WebAuthn.
// The operator submits each call and pays its fee, so the sender holds no XLM
// and keeps no seed phrase.

import {
  derToLowS,
  p256PointFromSpki,
  signWithPasskey,
  type OpenParams,
  type PasskeySign,
} from "@tuladhara/sdk";
import { DEPLOYMENT, familySettled, tuladhara } from "./chain";

/** Who confirms delivery on testnet: the family's test wallet, or their passkey wallet. */
export type FamilyWallet = "browser" | "passkey";

/** Who holds the passkey: the sender, or the family who confirms delivery. */
export type PasskeyRole = "sender" | "family";

const KEYS: Record<PasskeyRole, string> = {
  sender: "tuladhara.testnet.passkey",
  family: "tuladhara.testnet.family-passkey",
};

export interface PasskeyWallet {
  /** base64url credential id, to ask for this passkey again. */
  credentialId: string;
  /** The wallet contract's address (C…). */
  wallet: string;
}

const b64url = (b: Uint8Array): string =>
  btoa(String.fromCharCode(...b))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
const fromB64url = (s: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
const hex = (b: Uint8Array): string =>
  Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

export function passkeysAvailable(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.PublicKeyCredential === "function" &&
    !!DEPLOYMENT.passkeyWalletWasmHash
  );
}

export function savedPasskey(role: PasskeyRole = "sender"): PasskeyWallet | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEYS[role]) ?? "null") as PasskeyWallet | null;
    return v && typeof v.credentialId === "string" && /^C[A-Z2-7]{55}$/.test(v.wallet) ? v : null;
  } catch {
    return null;
  }
}

function webauthnMessage(e: unknown, fallback: string): Error {
  const name = e instanceof DOMException ? e.name : "";
  if (name === "NotAllowedError")
    return new Error("The passkey prompt was cancelled or timed out.");
  if (name === "SecurityError")
    return new Error("Passkeys need a secure page (https or localhost).");
  return e instanceof Error && e.message ? e : new Error(fallback);
}

async function post<T>(body: Record<string, string>): Promise<T> {
  const res = await fetch("/api/chain/passkey", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? "The passkey step failed.");
  return json;
}

/** Create a passkey on this device and a wallet contract that answers only to it. */
export async function createPasskeyWallet(role: PasskeyRole = "sender"): Promise<PasskeyWallet> {
  let credential: PublicKeyCredential | null;
  try {
    credential = (await navigator.credentials.create({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        rp: { name: "Tuladhara" },
        user: {
          id: crypto.getRandomValues(new Uint8Array(16)),
          name: `Tuladhara ${role} · ${new Date().toISOString().slice(0, 10)}`,
          displayName: `Tuladhara ${role} (testnet)`,
        },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }], // ES256: P-256, what the wallet verifies
        authenticatorSelection: { residentKey: "preferred", userVerification: "preferred" },
        attestation: "none",
        timeout: 120_000,
      },
    })) as PublicKeyCredential | null;
  } catch (e) {
    throw webauthnMessage(e, "Could not create a passkey.");
  }
  if (!credential) throw new Error("Could not create a passkey.");
  const spki = (credential.response as AuthenticatorAttestationResponse).getPublicKey();
  if (!spki) throw new Error("This passkey did not share a P-256 public key.");
  const point = p256PointFromSpki(new Uint8Array(spki));
  await familySettled();
  const { wallet } = await post<{ wallet: string }>({ kind: "wallet", publicKey: hex(point) });
  const saved: PasskeyWallet = { credentialId: b64url(new Uint8Array(credential.rawId)), wallet };
  localStorage.setItem(KEYS[role], JSON.stringify(saved));
  return saved;
}

function signer(pk: PasskeyWallet): PasskeySign {
  return async (payload) => {
    let credential: PublicKeyCredential | null;
    try {
      credential = (await navigator.credentials.get({
        publicKey: {
          challenge: Uint8Array.from(payload),
          allowCredentials: [{ type: "public-key", id: fromB64url(pk.credentialId) }],
          userVerification: "preferred",
          timeout: 120_000,
        },
      })) as PublicKeyCredential | null;
    } catch (e) {
      throw webauthnMessage(e, "The passkey did not sign.");
    }
    if (!credential) throw new Error("The passkey did not sign.");
    const r = credential.response as AuthenticatorAssertionResponse;
    return {
      authenticatorData: new Uint8Array(r.authenticatorData),
      clientDataJSON: new Uint8Array(r.clientDataJSON),
      signature: derToLowS(new Uint8Array(r.signature)),
    };
  };
}

/** Testnet only: the operator sends test USDC so the wallet holds `usdc`. */
export async function topUpPasskeyWallet(pk: PasskeyWallet, usdc: number): Promise<string | null> {
  return (
    await post<{ hash: string | null }>({ kind: "topup", wallet: pk.wallet, usdc: usdc.toFixed(2) })
  ).hash;
}

const operator = () => DEPLOYMENT.accounts.operator;

async function submit(xdr: string): Promise<{ hash: string; value: string | null }> {
  return post<{ hash: string; value: string | null }>({ kind: "call", xdr });
}

export async function passkeyOpen(
  pk: PasskeyWallet,
  p: OpenParams,
): Promise<{ hash: string; id: bigint }> {
  const tx = await tuladhara().openFrom(operator(), pk.wallet, p);
  const sent = await submit(await signWithPasskey(tx, pk.wallet, signer(pk)));
  if (sent.value === null) throw new Error("The payment opened without an id.");
  return { hash: sent.hash, id: BigInt(sent.value) };
}

export async function passkeyFund(pk: PasskeyWallet, id: bigint): Promise<{ hash: string }> {
  const tx = await tuladhara().fundFrom(operator(), pk.wallet, id);
  return submit(await signWithPasskey(tx, pk.wallet, signer(pk)));
}

/** Anyone may refund an unpaid payment; the operator pays the fee. */
export async function passkeyRefund(pk: PasskeyWallet, id: bigint): Promise<{ hash: string }> {
  const tx = await tuladhara().refundFrom(operator(), id);
  return submit(await signWithPasskey(tx, pk.wallet, signer(pk)));
}

/** The family confirms what arrived with their passkey; the operator pays the fee. */
export async function passkeyAttest(
  pk: PasskeyWallet,
  id: bigint,
  deliveredMinor: bigint,
): Promise<{ hash: string }> {
  const tx = await tuladhara().attestFrom(operator(), pk.wallet, id, deliveredMinor);
  return submit(await signWithPasskey(tx, pk.wallet, signer(pk)));
}
