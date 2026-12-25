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
  axelarscanLink,
  estimateFeeStroops,
  feeWithMargin,
  findDelivery,
  fromStroops,
  fundWithFriendbot,
  keypairSigner,
  proofRecord,
  submitOperation,
  TESTNET,
  toStroops,
  Tuladhara,
  type Deployment,
  type ProofRecord,
} from "@tuladhara/sdk";
import { BaseError, ContractFunctionRevertedError, type Hex } from "viem";
import { etherscan, sepoliaClient, shortError } from "./sepolia.js";

const USAGE = "receipt-to-ethereum.ts [--check] <receipt id>";
const MAX_FEE = toStroops("5"); // XLM has seven decimals, as USDC does
const DELIVERY_MS = 5 * 60_000;
const POLL_MS = 5_000;
const PAYOUT_KINDS = ["simulated", "Fystack id (USDC leg only; baht simulated)", "unverified"];

const deployment = JSON.parse(
  readFileSync(new URL("../deployments/testnet.json", import.meta.url), "utf8"),
) as Deployment;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The receipt as ReceiptProof should hold it, read from Stellar. */
async function fromStellar(id: bigint): Promise<ProofRecord> {
  const tuladhara = new Tuladhara(TESTNET, deployment);
  const [receipt, remittance] = await Promise.all([tuladhara.receipt(id), tuladhara.get(id)]);
  return proofRecord(receipt, remittance.gaian_order_id);
}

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
async function compare(proof: Hex, expected: ProofRecord): Promise<void> {
  const found = await fromSepolia(proof, expected.id);
  if (!found) throw new Error(`Sepolia has no receipt ${expected.id}.`);
  let different = 0;
  for (const [field, want] of Object.entries(expected)) {
    const got = found.receipt[field as keyof ProofRecord];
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
