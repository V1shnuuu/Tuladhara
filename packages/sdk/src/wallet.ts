import { Asset, BASE_FEE, Horizon, Operation, rpc, TransactionBuilder } from "@stellar/stellar-sdk";
import type { Signer } from "./chain.js";
import { fromStroops, toStroops, type Deployment, type NetworkConfig } from "./network.js";

export function usdcAsset(d: Deployment): Asset {
  return new Asset("USDC", d.external.usdcIssuer);
}

function horizon(net: NetworkConfig): Horizon.Server {
  return new Horizon.Server(net.horizonUrl);
}

/**
 * Whether an account exists. Asks Soroban RPC (a JSON-RPC POST) rather than
 * Horizon, whose 404 for a new account shows up as an error in browser consoles.
 */
export async function accountExists(net: NetworkConfig, address: string): Promise<boolean> {
  try {
    await new rpc.Server(net.rpcUrl).getAccount(address);
    return true;
  } catch (e) {
    if (/not found/i.test(e instanceof Error ? e.message : String(e))) return false;
    throw e;
  }
}

/** Create and fund a testnet account with friendbot. No-op if it already exists. */
export async function fundWithFriendbot(net: NetworkConfig, address: string): Promise<void> {
  if (!net.friendbotUrl) throw new Error(`${net.name} has no friendbot`);
  if (await accountExists(net, address)) return;
  const res = await fetch(`${net.friendbotUrl}?addr=${encodeURIComponent(address)}`);
  if (!res.ok && !(await accountExists(net, address)))
    throw new Error(`friendbot refused (${res.status})`);
}

export interface Balances {
  xlm: bigint;
  /** null when the account has no USDC trustline. */
  usdc: bigint | null;
}

async function loadAccount(net: NetworkConfig, address: string): Promise<Horizon.AccountResponse> {
  // Horizon can trail a just-closed ledger (e.g. right after friendbot) by a moment.
  for (let attempt = 0; ; attempt++) {
    try {
      return await horizon(net).loadAccount(address);
    } catch (e) {
      const notFound =
        (e as { response?: { status?: number } }).response?.status === 404 ||
        (e as Error).name === "NotFoundError";
      if (!notFound || attempt >= 5) throw e;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

export async function balances(
  net: NetworkConfig,
  d: Deployment,
  address: string,
): Promise<Balances> {
  const account = await loadAccount(net, address);
  let xlm = 0n;
  let usdc: bigint | null = null;
  for (const b of account.balances) {
    if (b.asset_type === "native") xlm = toStroops(b.balance);
    else if (
      "asset_code" in b &&
      b.asset_code === "USDC" &&
      b.asset_issuer === d.external.usdcIssuer
    )
      usdc = toStroops(b.balance);
  }
  return { xlm, usdc };
}

/**
 * Make sure `signer` holds at least `minimum` USDC (stroops): add the trustline
 * if missing and buy the shortfall plus `headroom` for XLM on the testnet DEX.
 * Returns the transaction hash, or null when nothing was needed.
 */
export async function ensureUsdc(
  net: NetworkConfig,
  d: Deployment,
  signer: Signer,
  minimum: bigint,
  headroom = 0n,
): Promise<string | null> {
  const server = horizon(net);
  const usdc = usdcAsset(d);
  const have = await balances(net, d, signer.address);
  const current = have.usdc ?? 0n;
  if (have.usdc !== null && current >= minimum) return null;

  const account = await loadAccount(net, signer.address);
  const builder = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: net.passphrase,
  }).setTimeout(60);
  if (have.usdc === null) builder.addOperation(Operation.changeTrust({ asset: usdc }));
  if (current < minimum) {
    const buy = fromStroops(minimum - current + headroom);
    const paths = await server.strictReceivePaths([Asset.native()], usdc, buy).call();
    const best = paths.records.sort((a, b) => Number(a.source_amount) - Number(b.source_amount))[0];
    if (!best) throw new Error("No XLM to USDC path on the DEX right now.");
    const sendMax = fromStroops((toStroops(best.source_amount) * 110n) / 100n); // 10% slippage room
    builder.addOperation(
      Operation.pathPaymentStrictReceive({
        sendAsset: Asset.native(),
        sendMax,
        destination: signer.address,
        destAsset: usdc,
        destAmount: buy,
        path: best.path.map((p) =>
          p.asset_type === "native" ? Asset.native() : new Asset(p.asset_code, p.asset_issuer),
        ),
      }),
    );
  }
  const tx = builder.build();
  const { signedTxXdr } = await signer.signTransaction(tx.toXDR(), {
    networkPassphrase: net.passphrase,
    address: signer.address,
  });
  const res = await server.submitTransaction(
    TransactionBuilder.fromXDR(signedTxXdr, net.passphrase),
  );
  return res.hash;
}
