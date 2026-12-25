// Deploys the two halves of the Axelar receipt proof and binds them: receipt_sender on Stellar
// testnet, ReceiptProof on Ethereum Sepolia, then receipt_sender.set_destination.
//
//   pnpm --filter @tuladhara/scripts exec tsx deploy-receipt-proof.ts [--dry-run]
//
// Needs `pnpm build` first. Stellar uses the CLI identity tuladhara-admin; Sepolia uses
// SEPOLIA_PRIVATE_KEY. --dry-run only reads. A run that stops midway resumes from
// deployments/receipt-proof.progress.json. Testnet only.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  BASE_FEE,
  Contract,
  Operation,
  rpc,
  StrKey,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { receiptProofAbi, receiptProofBytecode } from "@tuladhara/receipt-proof";
import { balances, fromStroops, TESTNET, toStroops, type Deployment } from "@tuladhara/sdk";
import {
  createWalletClient,
  encodeDeployData,
  formatEther,
  getAddress,
  keccak256,
  stringToHex,
  type Address,
  type Hex,
} from "viem";
import { sepolia } from "viem/chains";
import { AXELAR } from "./axelar.js";
import {
  etherscan,
  sepoliaAccount,
  sepoliaClient,
  sepoliaTransport,
  setting,
  shortError,
} from "./sepolia.js";

const ADMIN = "tuladhara-admin";
const ROOT = new URL("../", import.meta.url);
const DEPLOYMENT_FILE = new URL("deployments/testnet.json", ROOT);
const PROGRESS_FILE = new URL("deployments/receipt-proof.progress.json", ROOT);
const WASM = "target/wasm32v1-none/release/receipt_sender.wasm";
const MIN_ADMIN_XLM = toStroops("50");

interface Progress {
  sender?: string;
  proofTx?: Hex;
  proof?: Address;
}

const readDeployment = () => JSON.parse(readFileSync(DEPLOYMENT_FILE, "utf8")) as Deployment;

function readProgress(): Progress {
  if (!existsSync(PROGRESS_FILE)) return {};
  return JSON.parse(readFileSync(PROGRESS_FILE, "utf8")) as Progress;
}

const saveProgress = (progress: Progress) =>
  writeFileSync(PROGRESS_FILE, JSON.stringify(progress, null, 2) + "\n");

function stellar(args: string[]): string {
  const out = execFileSync("stellar", args, {
    cwd: fileURLToPath(ROOT),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return out.trim().split(/\r?\n/).at(-1) ?? "";
}

/** A contract call as the admin. `send: false` only simulates. */
function invoke(contract: string, fn: string, args: string[], send: boolean): unknown {
  const out = stellar([
    ...["contract", "invoke", "--id", contract, "--source", ADMIN, "--network", "testnet"],
    ...(send ? [] : ["--send=no"]),
    ...["--", fn, ...args],
  ]);
  return out ? JSON.parse(out) : null;
}

const senderConfig = (deployment: Deployment, admin: string) => ({
  admin,
  receipts: deployment.contracts.receipts,
  remittance: deployment.contracts.remittance,
  gateway: AXELAR.stellar.gateway,
  gas_service: AXELAR.stellar.gasService,
  gas_token: AXELAR.stellar.gasToken,
  destination_chain: AXELAR.ethereum.chain,
});

const proofArgs = (sender: string) =>
  [AXELAR.ethereum.gateway, AXELAR.stellar.chain, sender] as const;

// ---- checks, all read-only ---------------------------------------------------

/** The admin's address. It must already exist: nothing is generated or funded here. */
function adminAddress(deployment: Deployment): string {
  const admin = stellar(["keys", "address", ADMIN]);
  if (admin !== deployment.accounts.admin)
    throw new Error(`${ADMIN} is ${admin}, not the admin in deployments/testnet.json.`);
  return admin;
}

async function checkStellar(deployment: Deployment, admin: string): Promise<void> {
  const server = new rpc.Server(TESTNET.rpcUrl);
  const { receipts, remittance } = deployment.contracts;
  const { gateway, gasService, gasToken } = AXELAR.stellar;
  for (const id of [receipts, remittance, gateway, gasService, gasToken]) {
    const found = await server.getLedgerEntries(new Contract(id).getFootprint());
    if (found.entries.length === 0) throw new Error(`${id} is not a contract on testnet.`);
  }
  const { xlm } = await balances(TESTNET, deployment, admin);
  console.log(`Stellar admin ${admin}: ${fromStroops(xlm)} XLM`);
  if (xlm < MIN_ADMIN_XLM)
    throw new Error(`The admin needs at least ${fromStroops(MIN_ADMIN_XLM)} XLM.`);
}

/** What uploading the wasm would cost, from a simulation. */
async function uploadFee(admin: string): Promise<string> {
  const server = new rpc.Server(TESTNET.rpcUrl);
  const tx = new TransactionBuilder(await server.getAccount(admin), {
    fee: BASE_FEE,
    networkPassphrase: TESTNET.passphrase,
  })
    .addOperation(Operation.uploadContractWasm({ wasm: readFileSync(new URL(WASM, ROOT)) }))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim)) throw new Error("the wasm upload does not simulate");
  return fromStroops(BigInt(sim.minResourceFee));
}

async function checkSepolia(): Promise<void> {
  const chainId = await sepoliaClient.getChainId();
  if (chainId !== AXELAR.ethereum.chainId)
    throw new Error(`SEPOLIA_RPC_URL is chain ${chainId}, not Sepolia.`);
  const code = await sepoliaClient.getCode({ address: AXELAR.ethereum.gateway });
  if (!code) throw new Error("No Axelar gateway code on Sepolia.");
}

/** What ReceiptProof would cost to deploy. Before the sender exists a placeholder of its length stands in. */
async function proofCost(sender: string | undefined): Promise<bigint> {
  const data = encodeDeployData({
    abi: receiptProofAbi,
    bytecode: receiptProofBytecode,
    args: proofArgs(sender ?? StrKey.encodeContract(Buffer.alloc(32))),
  });
  const [gas, price] = await Promise.all([
    sepoliaClient.estimateGas({ data }),
    sepoliaClient.getGasPrice(),
  ]);
  console.log(`ReceiptProof deployment: ${gas} gas, about ${formatEther(gas * price)} ETH`);
  return gas * price;
}

async function checkBalance(cost: bigint): Promise<void> {
  const { address } = sepoliaAccount();
  const balance = await sepoliaClient.getBalance({ address });
  console.log(`Sepolia deployer ${address}: ${formatEther(balance)} ETH`);
  // Twice the estimate: the gas price moves between now and the transaction.
  if (balance < 2n * cost) throw new Error("Not enough Sepolia ETH for the deployment.");
}

// ---- the three steps ---------------------------------------------------------

function deploySender(deployment: Deployment, admin: string): string {
  console.log("Deploying receipt_sender on Stellar...");
  return stellar([
    ...["contract", "deploy", "--wasm", WASM, "--source", ADMIN, "--network", "testnet"],
    ...["--", "--config", JSON.stringify(senderConfig(deployment, admin))],
  ]);
}

async function deployProof(progress: Progress, sender: string): Promise<Address> {
  if (!progress.proofTx) {
    const wallet = createWalletClient({
      account: sepoliaAccount(),
      chain: sepolia,
      transport: sepoliaTransport(),
    });
    progress.proofTx = await wallet.deployContract({
      abi: receiptProofAbi,
      bytecode: receiptProofBytecode,
      args: proofArgs(sender),
    });
    saveProgress(progress);
  }
  console.log(`ReceiptProof deployment: ${etherscan(progress.proofTx)}`);
  const receipt = await sepoliaClient.waitForTransactionReceipt({
    hash: progress.proofTx,
    timeout: 5 * 60_000,
  });
  if (receipt.status !== "success" || !receipt.contractAddress) {
    delete progress.proofTx;
    saveProgress(progress);
    throw new Error("The ReceiptProof deployment reverted. Run again to retry it.");
  }
  return getAddress(receipt.contractAddress);
}

/** A resumed sender must still read the contracts deployments/testnet.json names. */
function verifySender(sender: string, want: ReturnType<typeof senderConfig>): void {
  const got = invoke(sender, "config", [], false) as Record<string, unknown>;
  const wrong = Object.entries(want).filter(([key, value]) => got[key] !== value);
  if (wrong.length > 0)
    throw new Error(`${sender} was built with another ${wrong.map(([key]) => key).join(", ")}.`);
}

/** The deployed contract must trust our gateway, chain and sender: the destination is for good. */
async function verifyProof(proof: Address, sender: string): Promise<void> {
  const read = (functionName: "gateway" | "sourceChainHash" | "sourceAddressHash") =>
    sepoliaClient.readContract({ address: proof, abi: receiptProofAbi, functionName });
  const [gateway, chain, address] = await Promise.all([
    read("gateway"),
    read("sourceChainHash"),
    read("sourceAddressHash"),
  ]);
  const [wantGateway, wantChain, wantAddress] = proofArgs(sender);
  if (
    gateway !== getAddress(wantGateway) ||
    chain !== keccak256(stringToHex(wantChain)) ||
    address !== keccak256(stringToHex(wantAddress))
  )
    throw new Error(`${proof} does not trust this sender and gateway.`);
}

function setDestination(sender: string, admin: string, proof: Address): void {
  const current = invoke(sender, "destination", [], false);
  if (current === proof) return;
  if (current !== null) throw new Error(`${sender} already sends to ${String(current)}.`);
  console.log("Setting the destination...");
  invoke(sender, "set_destination", ["--admin", admin, "--evm_address", proof], true);
}

/** Adds one key to deployments/testnet.json and changes nothing else in it. */
function record(sender: string, proof: Address, proofTx: Hex): void {
  const receiptProof = {
    deployedAt: new Date().toISOString(),
    sender,
    proof,
    proofTx,
    stellar: AXELAR.stellar,
    ethereum: AXELAR.ethereum,
  };
  const out = { ...readDeployment(), receiptProof };
  writeFileSync(DEPLOYMENT_FILE, JSON.stringify(out, null, 2) + "\n");
  rmSync(PROGRESS_FILE);
  console.log(JSON.stringify(receiptProof, null, 2));
}

// ---- command line ------------------------------------------------------------

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  // An unknown flag must stop here: a mistyped --dry-run would otherwise deploy.
  if (argv.some((a) => a !== "--dry-run"))
    throw new Error("Usage: deploy-receipt-proof.ts [--dry-run]");
  const dryRun = argv.includes("--dry-run");
  const deployment = readDeployment();
  if (deployment.receiptProof)
    throw new Error("deployments/testnet.json already has a receiptProof entry.");

  const progress = readProgress();
  const admin = adminAddress(deployment);
  await checkStellar(deployment, admin);
  await checkSepolia();
  stellar(["contract", "build", "--package", "receipt_sender"]);
  console.log(`receipt_sender upload: about ${await uploadFee(admin)} XLM in resource fees`);
  const cost = await proofCost(progress.sender);
  console.log("receipt_sender constructor:", senderConfig(deployment, admin));
  console.log("ReceiptProof constructor:", proofArgs(progress.sender ?? "<receipt_sender id>"));
  if (Object.keys(progress).length > 0) console.log("Resuming from:", progress);
  if (dryRun && !setting("SEPOLIA_PRIVATE_KEY")) {
    console.log("Dry run: SEPOLIA_PRIVATE_KEY is not set, so no balance was checked.");
    return;
  }
  if (!progress.proofTx) await checkBalance(cost);
  if (dryRun) return console.log("Dry run: nothing was sent.");

  const sender = (progress.sender ??= deploySender(deployment, admin));
  saveProgress(progress);
  console.log(`receipt_sender: ${sender}`);
  verifySender(sender, senderConfig(deployment, admin));
  const proof = (progress.proof ??= await deployProof(progress, sender));
  saveProgress(progress);
  console.log(`ReceiptProof: ${proof}`);
  await verifyProof(proof, sender);
  setDestination(sender, admin, proof);
  record(sender, proof, progress.proofTx!);
}

main().catch((e: unknown) => {
  const stderr = (e as { stderr?: string }).stderr;
  console.error(stderr || shortError(e));
  process.exitCode = 1;
});
