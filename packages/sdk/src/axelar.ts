// The Axelar testnet route Stellar -> Ethereum Sepolia and the receipt proof sent over it, shared by
// the scripts and the web app. Chain facts checked against
// axelar-contract-deployments/axelar-chains-config/info/testnet.json on 2026-12-25.
import type { ReceiptView } from "./chain.js";

export const AXELAR = {
  stellar: {
    chain: "stellar-2026-q1-2",
    gateway: "CB2JYOOZPHO43R57TC5PXV22QICKIDC5NKRF62BZG2J6JYFUIQPIAYY3",
    gasService: "CCLZOCGHHC6F6JCZHEUP53LDQHRBPPCNRYXOVFZFS3O63OGRC47CKCGV",
    /** Native XLM. */
    gasToken: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  },
  ethereum: {
    chain: "ethereum-sepolia",
    chainId: 11155111,
    gateway: "0xe432150cce91c13a887f7D836923d5597adD8E31",
  },
} as const;

/**
 * Gas asked of Axelar for `ReceiptProof.execute`. Measured 2026-12-25 with eth_estimateGas on
 * Sepolia against the real gateway: about 716,000 for a first proof (Glamsterdam made new storage
 * slots expensive).
 */
export const EXECUTE_GAS_LIMIT = 900_000;

const API = "https://testnet.api.axelarscan.io";
export const axelarscanLink = (txHash: string) => `https://testnet.axelarscan.io/gmp/${txHash}`;

async function post(path: string, body: unknown): Promise<unknown> {
  const response = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`Axelarscan answered ${response.status}`);
  return response.json();
}

/** Axelar's price for delivering one proof, in stroops. */
export async function estimateFeeStroops(): Promise<bigint> {
  const fee = await post("/gmp/estimateGasFee", {
    sourceChain: AXELAR.stellar.chain,
    destinationChain: AXELAR.ethereum.chain,
    sourceTokenSymbol: "XLM",
    gasLimit: EXECUTE_GAS_LIMIT,
    gasMultiplier: "auto",
  });
  if (!/^[1-9]\d*$/.test(String(fee))) throw new Error("Axelarscan gave no fee estimate.");
  return BigInt(String(fee));
}

/** Over the estimate, so a price move does not strand the message. Axelar refunds what is unused. */
export const feeWithMargin = (estimate: bigint) => (estimate * 3n) / 2n;

export interface Delivery {
  status: string;
  is_insufficient_fee?: boolean;
  not_enough_gas_to_execute?: boolean;
  call?: { transactionHash: string; returnValues?: { payload?: string } };
  executed?: { transactionHash: string };
}

async function search(by: Record<string, unknown>): Promise<Delivery[]> {
  return ((await post("/gmp/searchGMP", by)) as { data?: Delivery[] }).data ?? [];
}

/** What Axelarscan knows about the message sent in `txHash`, once it has seen it. */
export async function findDelivery(txHash: string): Promise<Delivery | undefined> {
  return (await search({ txHash }))[0];
}

/**
 * The delivery that stored receipt `id`, among the latest messages from `sender`: the id is the
 * payload's second 32-byte word.
 */
export async function findExecutedProof(sender: string, id: bigint): Promise<Delivery | undefined> {
  const word = id.toString(16).padStart(64, "0");
  return (await search({ sourceAddress: sender, size: 25 })).find(
    (d) =>
      d.status === "executed" &&
      d.call?.returnValues?.payload?.slice(66, 130).toLowerCase() === word,
  );
}

/** A receipt as ReceiptProof holds it, field for field. */
export interface ProofRecord {
  id: bigint;
  usdcAmount: bigint;
  marketLocalMinor: bigint;
  quotedLocalMinor: bigint;
  paidLocalMinor: bigint;
  deliveredLocalMinor: bigint;
  spreadOpenBps: bigint;
  spreadPaidBps: bigint;
  /** 0 recipient, 1 optimistic, 2 arbiter. */
  basis: number;
  finalizedAt: bigint;
  currency: `0x${string}`;
  payoutOrderId: `0x${string}`;
}

const BASIS = ["Recipient", "Optimistic", "Arbiter"];

/** The first 32 bytes of `text`, zero-padded: what the sender contract puts in a bytes32. */
function bytes32(text: string): `0x${string}` {
  const word = new Uint8Array(32);
  word.set(new TextEncoder().encode(text).subarray(0, 32));
  return `0x${Array.from(word, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** What Ethereum should hold for a Stellar receipt and its payout order id. */
export function proofRecord(receipt: ReceiptView, orderId: string | null | undefined): ProofRecord {
  return {
    id: receipt.id,
    usdcAmount: receipt.usdc_amount,
    marketLocalMinor: receipt.oracle_local_open,
    quotedLocalMinor: receipt.quoted_local_minor,
    paidLocalMinor: receipt.paid_local_minor,
    deliveredLocalMinor: receipt.delivered_local_minor,
    spreadOpenBps: receipt.spread_open_bps,
    spreadPaidBps: receipt.spread_paid_bps,
    basis: BASIS.indexOf(receipt.basis),
    finalizedAt: receipt.finalized_at,
    currency: bytes32(receipt.local),
    payoutOrderId: bytes32(orderId ?? ""),
  };
}
