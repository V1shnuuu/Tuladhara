// The Ethereum side of lib/cctp.ts, with viem. Loaded with a dynamic import so
// the main page does not carry it.

import {
  burnArgs,
  CCTP,
  fetchFastFeeBps,
  parseHookData,
  TOKEN_MESSENGER_ABI,
  type Hex,
} from "@tuladhara/sdk";
import {
  createPublicClient,
  createWalletClient,
  custom,
  decodeFunctionData,
  erc20Abi,
  http,
  TransactionNotFoundError,
  TransactionReceiptNotFoundError,
  type PublicClient,
} from "viem";
import { sepolia } from "viem/chains";
import {
  BurnError,
  burnFailure,
  forgetDeadBurn,
  isRejection,
  loadRecord,
  quoteFor,
  saveRecord,
  usdcText,
  type BurnRecord,
  type BurnStage,
  type EthereumProvider,
  type TxFacts,
} from "./cctp";

/** For looking a burn up again after a reload, when no wallet is connected. */
const PUBLIC_RPC = "https://ethereum-sepolia-rpc.publicnode.com";
const CHAIN_HEX = "0xaa36a7";

const publicClient = () => createPublicClient({ chain: sepolia, transport: http(PUBLIC_RPC) });

async function onSepolia(provider: EthereumProvider): Promise<void> {
  const chain = async () => Number(await provider.request({ method: "eth_chainId" }));
  if ((await chain()) === CCTP.sepolia.chainId) return;
  try {
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: CHAIN_HEX }],
    });
  } catch {
    // Checked below, whatever the wallet said.
  }
  if ((await chain()) !== CCTP.sepolia.chainId)
    throw new BurnError(
      "Your wallet is on another network. Switch it to Sepolia, then try again. No USDC moved.",
    );
}

export interface SentBurn {
  record: BurnRecord;
  /** Resolves when the burn is mined, or shown never to happen. */
  settled: Promise<"mined" | "failed" | "cancelled" | "unknown">;
}

/** Approve if needed, then burn. The record is saved as soon as the wallet returns the hash. */
export async function burn(
  provider: EthereumProvider,
  units: bigint,
  destination: string,
  step: (text: string) => void,
): Promise<SentBurn> {
  let stage: BurnStage = "before";
  try {
    step("Connecting your Ethereum wallet");
    const [from] = (await provider.request({ method: "eth_requestAccounts" })) as Hex[];
    if (!from) throw new BurnError("Your wallet shared no account. Nothing was sent.");
    await onSepolia(provider);
    // No retries: a repeated send request could prompt, and burn, twice.
    const transport = custom(provider, { retryCount: 0 });
    const chain = createPublicClient({ chain: sepolia, transport });
    const wallet = createWalletClient({ account: from, chain: sepolia, transport });

    step("Checking your balance and Circle's fee");
    const token = { address: CCTP.sepolia.usdc, abi: erc20Abi } as const;
    const spender = CCTP.sepolia.tokenMessenger;
    const allowance = () =>
      chain.readContract({ ...token, functionName: "allowance", args: [from, spender] });
    const [eth, usdc, allowed] = await Promise.all([
      chain.getBalance({ address: from }),
      chain.readContract({ ...token, functionName: "balanceOf", args: [from] }),
      allowance(),
    ]);
    if (usdc < units)
      throw new BurnError(
        `This wallet has ${usdcText(usdc)} test USDC on Sepolia, which is not enough. Nothing was sent.`,
      );
    if (eth === 0n)
      throw new BurnError("This wallet has no Sepolia ETH to pay the gas. Nothing was sent.");
    const quote = quoteFor(units, await fetchFastFeeBps());
    if (!quote) throw new BurnError("That amount is too small after Circle's fee.");

    if (allowed < units) {
      stage = "approve";
      step(`Approve ${usdcText(units)} USDC in your wallet`);
      const hash = await wallet.writeContract({
        ...token,
        functionName: "approve",
        args: [spender, units],
      });
      step("Waiting for the approval on Sepolia");
      const receipt = await chain.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success" || (await allowance()) < units)
        throw new BurnError(
          "The approval did not go through for the full amount. No USDC moved. Try again.",
        );
      stage = "before";
    }

    await onSepolia(provider);
    const { request } = await chain.simulateContract({
      account: from,
      address: spender,
      abi: TOKEN_MESSENGER_ABI,
      functionName: "depositForBurnWithHook",
      args: burnArgs(units, destination, quote.maxFee),
    });
    if (loadRecord())
      throw new BurnError("An earlier transfer is not finished yet. Finish it first.");
    stage = "send";
    step("Confirm the transfer in your wallet");
    const burnHash = await wallet.writeContract({ ...request, account: from });

    const record: BurnRecord = {
      burnHash,
      destination,
      amount: units.toString(),
      from,
      nonce: null,
    };
    saveRecord(record);
    return { record, settled: watch(chain, record) };
  } catch (e) {
    const unsure = stage === "send" && !(e instanceof BurnError) && !isRejection(e);
    throw new BurnError(burnFailure(stage, e), unsure);
  }
}

/** Follow the burn until it is mined, keeping the saved hash right if it is sped up. */
async function watch(chain: PublicClient, sent: BurnRecord): SentBurn["settled"] {
  let record = sent;
  const save = (patch: Partial<BurnRecord>) => {
    // Only while it is still the saved one.
    if (loadRecord()?.burnHash !== record.burnHash) return;
    record = { ...record, ...patch };
    saveRecord(record);
  };
  try {
    await chain
      .getTransaction({ hash: record.burnHash })
      .then((tx) => save({ nonce: tx.nonce }))
      .catch(() => undefined);
    let cancelled = false;
    const receipt = await chain.waitForTransactionReceipt({
      hash: record.burnHash,
      timeout: 10 * 60_000,
      onReplaced: (r) => {
        if (r.reason === "repriced") save({ burnHash: r.transaction.hash });
        else cancelled = true;
      },
    });
    if (!cancelled && receipt.status === "success") return "mined";
    forgetDeadBurn(record.burnHash);
    return cancelled ? "cancelled" : "failed";
  } catch {
    return "unknown";
  }
}

const orNull = (e: unknown) => {
  if (e instanceof TransactionNotFoundError || e instanceof TransactionReceiptNotFoundError)
    return null;
  throw e;
};

/** Where a saved burn stands on Sepolia. "missing": the network has no such transaction. */
export async function checkBurn(
  burnHash: Hex,
): Promise<"mined" | "failed" | "pending" | "missing" | "unreachable"> {
  const chain = publicClient();
  try {
    const receipt = await chain.getTransactionReceipt({ hash: burnHash }).catch(orNull);
    if (receipt) return receipt.status === "success" ? "mined" : "failed";
    const tx = await chain.getTransaction({ hash: burnHash }).catch(orNull);
    return tx ? "pending" : "missing";
  } catch {
    return "unreachable";
  }
}

/** What the transaction at `hash` is, or null if Sepolia has none. */
export async function lookUpTx(hash: Hex): Promise<TxFacts | null> {
  const chain = publicClient();
  const tx = await chain.getTransaction({ hash }).catch(orNull);
  if (!tx) return null;
  const receipt = await chain.getTransactionReceipt({ hash }).catch(orNull);
  return {
    from: tx.from,
    to: tx.to,
    nonce: tx.nonce,
    mined: receipt !== null,
    burn: receipt?.status === "reverted" ? null : decodeBurn(tx.to, tx.input),
  };
}

function decodeBurn(to: string | null, data: Hex): TxFacts["burn"] {
  if (to?.toLowerCase() !== CCTP.sepolia.tokenMessenger.toLowerCase()) return null;
  try {
    const { args } = decodeFunctionData({ abi: TOKEN_MESSENGER_ABI, data });
    return { amount: args[0], recipient: parseHookData(args[7]) };
  } catch {
    return null;
  }
}
