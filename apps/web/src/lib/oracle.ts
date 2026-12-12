import {
  Account,
  Contract,
  Keypair,
  Networks,
  rpc,
  scValToNative,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { CORRIDOR, NETWORK, REFLECTOR_FIAT_TESTNET } from "@/lib/config";

export interface MarketReading {
  asset: string;
  price: string;
  decimals: number;
  timestamp: number;
  readAt: number;
  source: string;
}

const server = new rpc.Server(NETWORK.rpcUrl);
const oracle = new Contract(REFLECTOR_FIAT_TESTNET);
let cached: { at: number; reading: MarketReading } | null = null;

async function read(op: xdr.Operation): Promise<unknown> {
  // Read-only simulation: the source account only has to be well formed.
  const source = new Account(Keypair.random().publicKey(), "0");
  const tx = new TransactionBuilder(source, { fee: "100", networkPassphrase: Networks.TESTNET })
    .addOperation(op)
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) throw new Error("oracle simulation failed");
  return scValToNative(sim.result.retval);
}

/** The latest Reflector USD/THB price, cached for 15 s. Null when the oracle has no reading or is unreachable. */
export async function readMarket(): Promise<MarketReading | null> {
  const now = Date.now();
  if (cached && now - cached.at < 15_000) return cached.reading;
  try {
    const asset = xdr.ScVal.scvVec([
      xdr.ScVal.scvSymbol("Other"),
      xdr.ScVal.scvSymbol(CORRIDOR.code),
    ]);
    const [last, decimals] = await Promise.all([
      read(oracle.call("lastprice", asset)),
      read(oracle.call("decimals")),
    ]);
    if (!last || typeof last !== "object") return null;
    const { price, timestamp } = last as { price: bigint; timestamp: bigint };
    const reading: MarketReading = {
      asset: CORRIDOR.code,
      price: price.toString(),
      decimals: Number(decimals),
      timestamp: Number(timestamp),
      readAt: now,
      source: REFLECTOR_FIAT_TESTNET,
    };
    cached = { at: now, reading };
    return reading;
  } catch {
    return null;
  }
}
