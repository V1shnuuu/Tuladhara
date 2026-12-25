// Sends USDC from Ethereum Sepolia to Stellar testnet over Circle CCTP V2 (Fast Transfer).
//
//   pnpm --filter @tuladhara/scripts exec tsx cctp-send.ts <usdc> <G, C or M address> [--dry-run]
//   pnpm --filter @tuladhara/scripts exec tsx cctp-send.ts --resume <0x burn hash> [--dry-run]
//
// SEPOLIA_PRIVATE_KEY (testnet only) and an optional SEPOLIA_RPC_URL come from the
// environment or apps/web/.env.local. Only sending needs the key; a resume never burns.
// --dry-run sends nothing on either chain. Testnet only.
import { readFileSync } from "node:fs";
import { Contract, extractBaseAddress, Keypair, rpc, StrKey } from "@stellar/stellar-sdk";
import {
  balances,
  burnArgs,
  CCTP,
  cctpToStroops,
  fetchFastFeeBps,
  fromStroops,
  fundWithFriendbot,
  hexToBytes,
  isMinted,
  keypairSigner,
  maxFeeFor,
  mintAndForward,
  parseCctpAmount,
  parseHookData,
  TESTNET,
  tokenBalance,
  TOKEN_MESSENGER_ABI,
  validateMessage,
  waitForAttestation,
  type BurnArgs,
  type Deployment,
  type Hex,
} from "@tuladhara/sdk";
import {
  createPublicClient,
  createWalletClient,
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  formatEther,
  formatUnits,
  http,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";

const USAGE = `cctp-send.ts <usdc> <stellar recipient> [--dry-run]
cctp-send.ts --resume <0x burn hash> [--dry-run]`;
const ATTESTATION_MS = 5 * 60_000;

const deployment = JSON.parse(
  readFileSync(new URL("../deployments/testnet.json", import.meta.url), "utf8"),
) as Deployment;

function setting(name: string): string {
  const fromEnv = process.env[name];
  if (fromEnv) return fromEnv;
  let file: string;
  try {
    file = readFileSync(new URL("../apps/web/.env.local", import.meta.url), "utf8");
  } catch {
    return "";
  }
  const line = file.split(/\r?\n/).find((l) => l.trim().startsWith(`${name}=`));
  return (
    line
      ?.trim()
      .slice(name.length + 1)
      .replace(/^["']|["']$/g, "") ?? ""
  );
}

// No message here may contain the key.
function sepoliaAccount() {
  const key = setting("SEPOLIA_PRIVATE_KEY");
  if (!key) throw new Error("Set SEPOLIA_PRIVATE_KEY (a Sepolia test key) in apps/web/.env.local.");
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(key))
    throw new Error("SEPOLIA_PRIVATE_KEY must be 64 hex characters.");
  try {
    return privateKeyToAccount(`0x${key.replace(/^0x/, "")}`);
  } catch {
    throw new Error("SEPOLIA_PRIVATE_KEY is not a valid private key.");
  }
}

const transport = () => http(setting("SEPOLIA_RPC_URL") || undefined);
const sepoliaClient = createPublicClient({ chain: sepolia, transport: transport() });

const etherscan = (hash: string) => `https://sepolia.etherscan.io/tx/${hash}`;
const stellarTx = (hash: string) => `${TESTNET.explorer}/tx/${hash}`;
const usdc6 = (units: bigint) => `${formatUnits(units, 6)} USDC`;

// ---- Stellar ----------------------------------------------------------------

/** The account or contract that holds the balance: the G behind an M address. */
const holderOf = (recipient: string) =>
  StrKey.isValidContract(recipient) ? recipient : extractBaseAddress(recipient);

/** Throws unless `recipient` can be paid. A contract needs no trustline, but it must exist. */
async function checkRecipient(recipient: string): Promise<void> {
  const holder = holderOf(recipient);
  if (StrKey.isValidContract(holder)) {
    const server = new rpc.Server(TESTNET.rpcUrl);
    const found = await server.getLedgerEntries(new Contract(holder).getFootprint());
    if (found.entries.length === 0) throw new Error(`${holder} is not a contract on testnet.`);
    return;
  }
  const { usdc } = await balances(TESTNET, deployment, holder).catch((e: unknown) => {
    const status = (e as { response?: { status?: number } }).response?.status;
    if (status !== 404 && (e as Error).name !== "NotFoundError") throw e;
    throw new Error(`${holder} does not exist on Stellar testnet.`);
  });
  if (usdc === null)
    throw new Error(`${holder} has no USDC trustline (${deployment.external.usdcIssuer}).`);
}

// The reader only has to exist: nothing is signed or sent.
const stellarUsdc = (recipient: string) =>
  tokenBalance(
    TESTNET,
    deployment.external.usdcSac,
    holderOf(recipient),
    deployment.accounts.operator,
  );

/** Wait for the attestation of `burnHash` and mint on Stellar, unless that is already done. */
async function settle(burnHash: string, dryRun: boolean): Promise<void> {
  console.log("Waiting for Circle's attestation...");
  const { message, attestation, mintTxHash } = await waitForAttestation(burnHash, {
    timeoutMs: ATTESTATION_MS,
  });
  const { nonce, amount, feeExecuted, forwardRecipient } = validateMessage(message);
  console.log(`Attested: ${usdc6(amount - feeExecuted)} to ${forwardRecipient}`);
  console.log(`Fee charged: ${usdc6(feeExecuted)}`);

  const done = async () => {
    console.log("Already minted: this transfer is done.");
    if (mintTxHash) console.log(`Stellar: ${stellarTx(mintTxHash)}`);
    console.log(
      `Recipient's USDC now: ${fromStroops(await stellarUsdc(forwardRecipient))} on Stellar`,
    );
  };
  if (await isMinted(nonce)) return done();

  await checkRecipient(forwardRecipient);
  const before = await stellarUsdc(forwardRecipient);
  console.log(`Recipient's USDC before: ${fromStroops(before)}`);
  if (dryRun) {
    const due = fromStroops(cctpToStroops(amount - feeExecuted));
    console.log(`Dry run: not minted. mint_and_forward would pay ${due} USDC.`);
    return;
  }

  // A throwaway account pays the fee: the mint is permissionless.
  const payer = Keypair.random();
  await fundWithFriendbot(TESTNET, payer.publicKey());
  let mint: string;
  try {
    mint = await mintAndForward(message, attestation, keypairSigner(payer, TESTNET.passphrase));
  } catch (e) {
    if (await isMinted(nonce)) return done();
    throw e;
  }
  console.log(`Sepolia burn: ${etherscan(burnHash)}`);
  console.log(`Stellar mint: ${stellarTx(mint)}`);
  console.log(`Recipient's USDC after: ${fromStroops(await stellarUsdc(forwardRecipient))}`);
}

// ---- Sepolia ----------------------------------------------------------------

const burnData = (args: BurnArgs) =>
  encodeFunctionData({ abi: TOKEN_MESSENGER_ABI, functionName: "depositForBurnWithHook", args });

/** Print the burn from its calldata, so what is shown is what would be sent. */
function describeBurn(args: BurnArgs): void {
  const data = burnData(args);
  const [amount, domain, mintRecipient, burnToken, caller, maxFee, threshold, hookData] =
    decodeFunctionData({ abi: TOKEN_MESSENGER_ABI, data }).args;
  const contract = (bytes32: Hex) => StrKey.encodeContract(Buffer.from(hexToBytes(bytes32)));
  console.log(`depositForBurnWithHook on TokenMessengerV2 ${CCTP.sepolia.tokenMessenger}
  amount               ${usdc6(amount)} (${amount})
  destinationDomain    ${domain} (Stellar)
  mintRecipient        ${contract(mintRecipient)}
  burnToken            ${burnToken}
  destinationCaller    ${contract(caller)}
  maxFee               ${usdc6(maxFee)} (${maxFee})
  minFinalityThreshold ${threshold}
  hookData recipient   ${parseHookData(hookData)}
  calldata             ${data}`);
}

async function succeeded(hash: Hex, what: string): Promise<Hex> {
  const receipt = await sepoliaClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`the ${what} reverted: ${etherscan(hash)}`);
  return receipt.transactionHash; // differs from `hash` if the transaction was sped up
}

async function send(amount: bigint, recipient: string, dryRun: boolean): Promise<void> {
  await checkRecipient(recipient);

  const account = sepoliaAccount();
  const chainId = await sepoliaClient.getChainId();
  if (chainId !== CCTP.sepolia.chainId)
    throw new Error(`SEPOLIA_RPC_URL is chain ${chainId}, not Sepolia.`);

  const token = { address: CCTP.sepolia.usdc, abi: erc20Abi } as const;
  const spender = CCTP.sepolia.tokenMessenger;
  const [eth, usdc, allowance] = await Promise.all([
    sepoliaClient.getBalance({ address: account.address }),
    sepoliaClient.readContract({ ...token, functionName: "balanceOf", args: [account.address] }),
    sepoliaClient.readContract({
      ...token,
      functionName: "allowance",
      args: [account.address, spender],
    }),
  ]);
  console.log(`From ${account.address}: ${formatEther(eth)} ETH, ${usdc6(usdc)}`);
  if (eth === 0n) throw new Error("No Sepolia ETH for gas.");
  if (usdc < amount) throw new Error(`Not enough USDC: ${usdc6(amount)} needed.`);

  const feeBps = await fetchFastFeeBps();
  const args = burnArgs(amount, recipient, maxFeeFor(amount, feeBps));
  console.log(`Fast Transfer fee: ${feeBps} bps`);
  describeBurn(args);

  const burn = {
    account,
    address: spender,
    abi: TOKEN_MESSENGER_ABI,
    functionName: "depositForBurnWithHook",
    args,
  } as const;
  if (dryRun) {
    if (allowance >= amount) {
      await sepoliaClient.simulateContract(burn);
      console.log("Dry run: the burn simulates. Nothing was sent.");
    } else {
      console.log(
        `Dry run: nothing was sent. It would first approve ${usdc6(amount)}; the burn cannot be simulated before that.`,
      );
    }
    return;
  }

  const wallet = createWalletClient({ account, chain: sepolia, transport: transport() });
  if (allowance < amount) {
    const { request } = await sepoliaClient.simulateContract({
      ...token,
      account,
      functionName: "approve",
      args: [spender, amount],
    });
    const approval = await wallet.writeContract(request);
    console.log(`Approving: ${etherscan(approval)}`);
    await succeeded(approval, "approval");
  }

  const { request } = await sepoliaClient.simulateContract(burn);
  const sent = await wallet.writeContract(request);
  console.log(`Burn sent: ${sent}
If anything fails from here, finish with: cctp-send.ts --resume ${sent}`);
  const burnHash = await succeeded(sent, "burn");
  if (burnHash !== sent) console.log(`Burn replaced by ${burnHash}`);
  await settle(burnHash, false);
}

// ---- command line -----------------------------------------------------------

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes("--dry-run");
  const resume = argv.includes("--resume");
  const rest = argv.filter((a) => a !== "--dry-run" && a !== "--resume");
  // An unknown flag must stop here: a mistyped --dry-run would otherwise send.
  if (rest.some((a) => a.startsWith("-")) || rest.length !== (resume ? 1 : 2))
    throw new Error(`Usage:\n${USAGE}`);
  if (resume) await settle(rest[0]!, dryRun);
  else await send(parseCctpAmount(rest[0]!), rest[1]!, dryRun);
}

main().catch((e: unknown) => {
  // viem's full message can carry the RPC URL, which may hold an API key.
  const short = (e as { shortMessage?: string }).shortMessage;
  console.error(short ?? (e instanceof Error ? e.message : String(e)));
  process.exitCode = 1;
});
