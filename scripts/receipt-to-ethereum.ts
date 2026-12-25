// Sends a copy of a Stellar receipt to ReceiptProof on Ethereum Sepolia over Axelar, then reads it
// back there and compares every field.
//
//   pnpm --filter @tuladhara/scripts exec tsx receipt-to-ethereum.ts <receipt id>
//   pnpm --filter @tuladhara/scripts exec tsx receipt-to-ethereum.ts --check <receipt id>
//
// A throwaway friendbot account pays on Stellar, so no key is needed. --check only reads. Testnet
// only; needs `pnpm build` and a deployed pair (deploy-receipt-proof.ts).
import { readFileSync } from "node:fs";
import { Address, Contract, Keypair, nativeToScVal } from "@stellar/stellar-sdk";
import { receiptProofAbi } from "@tuladhara/receipt-proof";
import {
  fromStroops,
  fundWithFriendbot,
  keypairSigner,
  submitOperation,
  TESTNET,
  toStroops,
  Tuladhara,
  type Deployment,
} from "@tuladhara/sdk";
import { BaseError, ContractFunctionRevertedError, toHex, type Hex } from "viem";
import { axelarscanLink, estimateFeeStroops, findDelivery } from "./axelar.js";
import { etherscan, sepoliaClient, shortError } from "./sepolia.js";

const USAGE = "receipt-to-ethereum.ts [--check] <receipt id>";
/** Over the estimate, so a price move does not strand the message. Axelar refunds what is unused. */
const feeWithMargin = (estimate: bigint) => (estimate * 3n) / 2n;
const MAX_FEE = toStroops("5"); // XLM has seven decimals, as USDC does
const DELIVERY_MS = 5 * 60_000;
const POLL_MS = 5_000;
const BASIS = ["Recipient", "Optimistic", "Arbiter"];
const PAYOUT_KINDS = ["simulated", "Fystack id (USDC leg only; baht simulated)", "unverified"];

const deployment = JSON.parse(
  readFileSync(new URL("../deployments/testnet.json", import.meta.url), "utf8"),
) as Deployment;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The first 32 bytes of `text`, zero-padded: what the sender puts in a bytes32. */
function bytes32(text: string): Hex {
  const word = new Uint8Array(32);
  word.set(new TextEncoder().encode(text).subarray(0, 32));
  return toHex(word);
}

/** The receipt as ReceiptProof should hold it, read from Stellar. */
async function fromStellar(id: bigint) {
  const tuladhara = new Tuladhara(TESTNET, deployment);
  const [receipt, remittance] = await Promise.all([tuladhara.receipt(id), tuladhara.get(id)]);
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
    payoutOrderId: bytes32(remittance.gaian_order_id ?? ""),
  };
}

type Expected = Awaited<ReturnType<typeof fromStellar>>;

async function fromSepolia(proof: Hex, id: bigint) {
  try {
    const [receipt, simulated, kind] = await sepoliaClient.readContract({
      address: proof,
      abi: receiptProofAbi,
      functionName: "getReceipt",
      args: [id],
    });
    return { receipt, simulated, kind };
  } catch (e) {
    if (revertName(e) === "UnknownReceipt") return undefined;
    throw e;
  }
}

/** The Solidity error behind a failed read, if that is what failed. */
function revertName(e: unknown): string | undefined {
  if (!(e instanceof BaseError)) return undefined;
  const cause = e.walk((c) => c instanceof ContractFunctionRevertedError);
  return cause instanceof ContractFunctionRevertedError ? cause.data?.errorName : undefined;
}

/** Print each field as Ethereum holds it, and exit non-zero on any difference. */
async function compare(proof: Hex, expected: Expected): Promise<void> {
  const found = await fromSepolia(proof, expected.id);
  if (!found) throw new Error(`Sepolia has no receipt ${expected.id}.`);
  let different = 0;
  for (const [field, want] of Object.entries(expected)) {
    const got = found.receipt[field as keyof Expected];
    const same = String(got).toLowerCase() === String(want).toLowerCase();
    if (!same) different++;
    console.log(`  ${field.padEnd(20)} ${String(got)}${same ? "" : `   STELLAR: ${String(want)}`}`);
  }
  console.log(`  payout               ${PAYOUT_KINDS[found.kind]}, simulated: ${found.simulated}`);
  if (different > 0) throw new Error(`MISMATCH in ${different} field(s).`);
  console.log(`MATCH: receipt ${expected.id} on Sepolia is the Stellar receipt.`);
}

/** Pay the estimated fee from a fresh friendbot account and send. Returns the transaction hash. */
async function send(sender: string, id: bigint): Promise<string> {
  const fee = feeWithMargin(await estimateFeeStroops());
  if (fee > MAX_FEE)
    throw new Error(`The fee, ${fromStroops(fee)} XLM, is over the ${fromStroops(MAX_FEE)} cap.`);
  console.log(`Axelar gas: ${fromStroops(fee)} XLM`);
  const payer = Keypair.random();
  await fundWithFriendbot(TESTNET, payer.publicKey());
  const op = new Contract(sender).call(
    "send",
    new Address(payer.publicKey()).toScVal(),
    nativeToScVal(id, { type: "u64" }),
    nativeToScVal(fee, { type: "i128" }),
  );
  const { hash } = await submitOperation(TESTNET, keypairSigner(payer, TESTNET.passphrase), op);
  return hash;
}

/** Wait until Axelar has executed this transaction's message on Sepolia. */
async function delivered(hash: string): Promise<void> {
  const deadline = Date.now() + DELIVERY_MS;
  let last = "";
  while (Date.now() < deadline) {
    // Axelarscan answering badly once is not a failed delivery.
    const found = await findDelivery(hash).catch(() => undefined);
    const status = found?.status ?? "not seen yet";
    // A gas warning is not final: it can show while Axelarscan is still indexing the payment.
    const short = found?.is_insufficient_fee || found?.not_enough_gas_to_execute;
    const report = short ? `${status} (Axelarscan reports not enough gas)` : status;
    if (report !== last) console.log(`Axelar: ${(last = report)}`);
    if (found?.executed && status === "executed") {
      console.log(`Sepolia: ${etherscan(found.executed.transactionHash)}`);
      return;
    }
    if (status === "error")
      throw new Error(`Axelar could not deliver: see ${axelarscanLink(hash)}`);
    await sleep(POLL_MS);
  }
  throw new Error(`Not delivered in time. Look at ${axelarscanLink(hash)}, then run --check.`);
}

/** A public RPC can be a few blocks behind the execution Axelar has just reported. */
async function arrived(proof: Hex, id: bigint): Promise<void> {
  for (let attempt = 0; attempt < 6; attempt++) {
    if (await fromSepolia(proof, id)) return;
    await sleep(POLL_MS);
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const check = argv.includes("--check");
  const rest = argv.filter((a) => a !== "--check");
  // An unknown flag must stop here: a mistyped --check would otherwise send.
  if (rest.length !== 1 || !/^[1-9]\d*$/.test(rest[0]!)) throw new Error(`Usage: ${USAGE}`);
  const entry = deployment.receiptProof;
  if (!entry) throw new Error("No receiptProof in deployments/testnet.json: deploy it first.");

  const id = BigInt(rest[0]!);
  const expected = await fromStellar(id);
  if (!check) {
    const hash = await send(entry.sender, id);
    console.log(`Stellar: ${TESTNET.explorer}/tx/${hash}`);
    console.log(`Axelarscan: ${axelarscanLink(hash)}`);
    await delivered(hash);
    await arrived(entry.proof as Hex, id);
  }
  await compare(entry.proof as Hex, expected);
}

main().catch((e: unknown) => {
  console.error(shortError(e));
  process.exitCode = 1;
});
