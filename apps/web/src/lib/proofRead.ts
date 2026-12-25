// Reads ReceiptProof on Ethereum Sepolia. Server code imports it directly; the page imports it only
// when a receipt is opened, so viem stays out of the main bundle.

import { receiptProofAbi } from "@tuladhara/receipt-proof";
import type { ProofRecord } from "@tuladhara/sdk";
import { BaseError, ContractFunctionRevertedError, createPublicClient, http, type Hex } from "viem";
import { sepolia } from "viem/chains";

const PUBLIC_RPC = "https://ethereum-sepolia-rpc.publicnode.com";
const client = createPublicClient({
  chain: sepolia,
  transport: http(PUBLIC_RPC, { timeout: 10_000, retryCount: 1 }),
});

export interface Held {
  record: ProofRecord;
  /** ReceiptProof's own answer to whether the baht payout was simulated. */
  simulated: boolean;
  /** The payout order id is one nobody can vouch for. */
  unverified: boolean;
}

/** `ReceiptProof.PayoutKind.Unverified`. */
const UNVERIFIED = 2;

function unknownReceipt(e: unknown): boolean {
  if (!(e instanceof BaseError)) return false;
  const cause = e.walk((c) => c instanceof ContractFunctionRevertedError);
  return (
    cause instanceof ContractFunctionRevertedError && cause.data?.errorName === "UnknownReceipt"
  );
}

/** What Ethereum holds for receipt `id`, or null when it holds nothing. */
export async function readProof(proof: string, id: bigint): Promise<Held | null> {
  try {
    const [record, simulated, kind] = await client.readContract({
      address: proof as Hex,
      abi: receiptProofAbi,
      functionName: "getReceipt",
      args: [id],
    });
    return { record, simulated, unverified: kind === UNVERIFIED };
  } catch (e) {
    if (unknownReceipt(e)) return null;
    throw e;
  }
}
