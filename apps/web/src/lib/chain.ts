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

// ---- Freighter -------------------------------------------------------------
// The sender can sign with their own Freighter account instead of the test
// wallet. The family keeps the in-browser wallet: it confirms receipt in this app.

export type SenderWallet = "browser" | "freighter";

const freighterApi = () => import("@stellar/freighter-api");

function freighterMessage(e: { message?: string } | string | undefined, fallback: string): string {
  const text = typeof e === "string" ? e : e?.message;
  return /declin|reject|denied/i.test(text ?? "") ? "You declined in Freighter." : text || fallback;
}

/** Ask Freighter for the sender's address, on testnet. Throws a sentence a person can act on. */
export async function connectFreighter(): Promise<string> {
  const f = await freighterApi();
  const connected = await f.isConnected();
  if (!connected.isConnected)
    throw new Error("Freighter is not installed in this browser. Add it from freighter.app, then try again.");
  const access = await f.requestAccess();
  if (access.error || !access.address)
    throw new Error(freighterMessage(access.error, "Freighter did not share an account."));
  const network = await f.getNetworkDetails();
  if (network.networkPassphrase !== TESTNET.passphrase)
    throw new Error("Freighter is on another network. Switch it to Testnet, then try again.");
  return access.address;
}

/** A signer that asks Freighter to approve each transaction for `address`. */
export function freighterSigner(address: string): Signer {
  return {
    address,
    signTransaction: async (xdr, opts) => {
      const f = await freighterApi();
      const signed = await f.signTransaction(xdr, {
        networkPassphrase: opts?.networkPassphrase ?? TESTNET.passphrase,
        address,
      });
      if (signed.error) throw new Error(freighterMessage(signed.error, "Freighter did not sign."));
      return { signedTxXdr: signed.signedTxXdr, signerAddress: signed.signerAddress };
    },
  };
}

/** The signer for a transfer's sender: the test wallet if it is that address, otherwise Freighter. */
export function senderSigner(address: string): Signer {
  const browser = wallets().sender;
  return browser.address === address ? browser : freighterSigner(address);
}

/** Headroom bought on first use, so later payments need no DEX trade. */
const USDC_HEADROOM = toStroops("50");

/**
 * Create the accounts if needed and make sure the sender holds `usdc`.
 * With the test wallet this signs silently; with Freighter it may ask twice
 * (a USDC trustline, then buying test USDC), and only when they are missing.
 * Safe to call repeatedly; concurrent calls share one run.
 */
let preparing: Promise<void> | null = null;
export function prepareWallets(usdc: number, sender: Signer = wallets().sender): Promise<void> {
  const run = async () => {
    const w = wallets();
    await Promise.all([
      fundWithFriendbot(TESTNET, sender.address),
      fundWithFriendbot(TESTNET, w.family.address),
    ]);
    await ensureUsdc(TESTNET, DEPLOYMENT, sender, toStroops(usdc.toFixed(2)), USDC_HEADROOM);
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
