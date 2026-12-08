import {
  ensureUsdc,
  fundWithFriendbot,
  keypairSigner,
  TESTNET,
  toStroops,
  Tuladhara,
  type Deployment,
  type Signer,
} from "@tuladhara/sdk";
import { Keypair } from "@stellar/stellar-sdk";
import deployment from "../../../../deployments/testnet.json";

export { TESTNET };

let instance: Tuladhara | null = null;
export function tuladhara(): Tuladhara {
  return (instance ??= new Tuladhara(TESTNET, deployment as Deployment));
}

export const DEPLOYMENT = deployment as Deployment;

export function txUrl(hash: string): string {
  return `${TESTNET.explorer}/tx/${hash}`;
}

export function accountUrl(address: string): string {
  return `${TESTNET.explorer}/account/${address}`;
}

// ---- test wallets ----------------------------------------------------------
// Testnet only: the sender's wallet and the family's wallet are keypairs kept
// in this browser, so a judge can run a real transfer without an extension.

const KEYS = { sender: "tuladhara.testnet.sender", family: "tuladhara.testnet.family" } as const;

function loadOrCreate(key: string): Keypair {
  const saved = localStorage.getItem(key);
  if (saved) {
    try {
      return Keypair.fromSecret(saved);
    } catch {
      // fall through and replace a corrupted entry
    }
  }
  const kp = Keypair.random();
  localStorage.setItem(key, kp.secret());
  return kp;
}

export interface Wallets {
  sender: Signer;
  family: Signer;
}

export function wallets(): Wallets {
  return {
    sender: keypairSigner(loadOrCreate(KEYS.sender), TESTNET.passphrase),
    family: keypairSigner(loadOrCreate(KEYS.family), TESTNET.passphrase),
  };
}

/** Headroom bought on first use, so later payments need no DEX trade. */
const USDC_HEADROOM = toStroops("50");

/**
 * Create both test accounts if needed and make sure the sender holds `usdc`.
 * Safe to call repeatedly; concurrent calls share one run.
 */
let preparing: Promise<void> | null = null;
export function prepareWallets(usdc: number): Promise<void> {
  const run = async () => {
    const w = wallets();
    await Promise.all([
      fundWithFriendbot(TESTNET, w.sender.address),
      fundWithFriendbot(TESTNET, w.family.address),
    ]);
    await ensureUsdc(TESTNET, DEPLOYMENT, w.sender, toStroops(usdc.toFixed(2)), USDC_HEADROOM);
  };
  const next = (preparing ?? Promise.resolve()).catch(() => undefined).then(run);
  preparing = next;
  return next;
}

// ---- operator (server side) ------------------------------------------------

export async function callOperator(
  action: "attach" | "payout" | "finalize",
  id: bigint,
): Promise<{ hash: string; escrow?: string; paidMinor?: string }> {
  const res = await fetch("/api/chain/operator", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, id: id.toString() }),
  });
  const body = (await res.json()) as {
    hash: string;
    escrow?: string;
    paidMinor?: string;
    error?: string;
  };
  if (!res.ok) throw new Error(body.error ?? `operator ${action} failed`);
  return body;
}
