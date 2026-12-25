import {
  accountExists,
  balances,
  contractWasmHash,
  ensureUsdc,
  fundWithFriendbot,
  sponsoredAccount,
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
  // Passkey wallets are contracts (C…), shown on the explorer's contract page.
  return `${TESTNET.explorer}/${address.startsWith("C") ? "contract" : "account"}/${address}`;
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

export type SenderWallet = "browser" | "freighter" | "passkey";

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
    throw new Error(
      "Freighter is not installed in this browser. Add it from freighter.app, then try again.",
    );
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
    await Promise.all([fundWithFriendbot(TESTNET, sender.address), ensureFamily(w.family)]);
    await ensureUsdc(TESTNET, DEPLOYMENT, sender, toStroops(usdc.toFixed(2)), USDC_HEADROOM);
  };
  const next = (preparing ?? Promise.resolve()).catch(() => undefined).then(run);
  preparing = next;
  return next;
}

/**
 * Make sure USDC sent from Ethereum can arrive at `address`: the test wallet exists
 * with a USDC trustline (nothing is bought), or the passkey wallet is deployed.
 */
export function prepareReceiver(address: string): Promise<void> {
  const run = async () => {
    if (address.startsWith("C")) {
      if ((await contractWasmHash(TESTNET, address)) !== DEPLOYMENT.passkeyWalletWasmHash)
        throw new Error("This is not a passkey wallet.");
      return;
    }
    const signer = wallets().sender;
    if (signer.address !== address) throw new Error("This is not the test wallet.");
    await fundWithFriendbot(TESTNET, address);
    await ensureUsdc(TESTNET, DEPLOYMENT, signer, 0n);
    if ((await balances(TESTNET, DEPLOYMENT, address)).usdc === null)
      throw new Error("The USDC trustline was not added.");
  };
  // The same queue as prepareWallets: both change the test wallet's account.
  const next = (preparing ?? Promise.resolve()).catch(() => undefined).then(run);
  preparing = next;
  return next;
}

// ---- sponsored family account ----------------------------------------------
// The family never holds XLM. The operator sponsors their account's reserve
// (it starts with a zero balance) and pays the fee for their one transaction,
// the delivery confirmation, with a fee bump. See /api/chain/sponsor.

async function sponsor<T>(kind: "account" | "attest", xdr: string): Promise<T> {
  const res = await fetch("/api/chain/sponsor", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ kind, xdr }),
  });
  const body = (await res.json()) as T & { error?: string; retry?: boolean };
  if (!res.ok)
    throw Object.assign(new Error(body.error ?? `sponsor ${kind} failed`), {
      status: res.status,
      retry: body.retry === true,
    });
  return body;
}

/** Make sure the family's account exists (sponsored, no XLM). */
export function prepareFamily(): Promise<void> {
  return ensureFamily(wallets().family);
}

/**
 * Wait for a family account creation already under way. Its envelope carries
 * the operator's next sequence number, so another operator transaction started
 * meanwhile would make it build again.
 */
export function familySettled(): Promise<void> {
  return (familyPending ?? Promise.resolve()).catch(() => undefined);
}

let familyPending: Promise<void> | null = null;

/** Create the family's account with a sponsored reserve and no XLM. Friendbot if sponsoring fails. */
function ensureFamily(family: Signer): Promise<void> {
  // Callers share one attempt, so two of them never race each other.
  familyPending ??= createFamily(family).finally(() => {
    familyPending = null;
  });
  return familyPending;
}

async function createFamily(family: Signer): Promise<void> {
  if (await accountExists(TESTNET, family.address)) return;
  try {
    // The envelope carries the operator's sequence; if another operator
    // transaction took it first, build it again.
    for (let attempt = 1; ; attempt++) {
      try {
        const xdr = await sponsoredAccount(TESTNET, DEPLOYMENT.accounts.operator, family);
        await sponsor<{ hash: string }>("account", xdr);
        return;
      } catch (e) {
        if (!(e as { retry?: boolean }).retry || attempt >= 4) throw e;
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      }
    }
  } catch {
    await fundWithFriendbot(TESTNET, family.address);
  }
}

/** The family signs their confirmation; the operator submits it and pays the fee. */
export async function sponsoredAttest(
  id: bigint,
  deliveredMinor: bigint,
): Promise<{ hash: string }> {
  const xdr = await tuladhara().signAttestDelivery(wallets().family, id, deliveredMinor);
  return sponsor<{ hash: string }>("attest", xdr);
}

// ---- operator (server side) ------------------------------------------------

export async function callOperator(
  action: "attach" | "payout" | "finalize",
  id: bigint,
  /** For a payout: the recipient's QR and the sender's salt, checked against the commitment made at open. */
  proof?: { qr: string; salt: string },
): Promise<{ hash: string; escrow?: string; paidMinor?: string; orderId?: string }> {
  const res = await fetch("/api/chain/operator", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, id: id.toString(), ...(proof ? { proof } : {}) }),
  });
  const body = (await res.json()) as {
    hash: string;
    escrow?: string;
    paidMinor?: string;
    orderId?: string;
    error?: string;
  };
  if (!res.ok) throw new Error(body.error ?? `operator ${action} failed`);
  return body;
}
