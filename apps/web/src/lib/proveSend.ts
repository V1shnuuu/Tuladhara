// What the operator does with a receipt id (POST /api/chain/prove): pay Axelar to carry that receipt
// to Ethereum, at most once at a time. The chains, Axelar and the signer are passed in, so tests can
// run this without any of them. The caller supplies only the id.

import { AXELAR, contractCall, TESTNET, type Signer } from "@tuladhara/sdk";
import { Address, scValToNative, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import type { Budget } from "./guard";

/** Most gas one proof may pay Axelar: 0.5 XLM. They cost about 0.09. */
export const MAX_PROOF_GAS = 5_000_000n;
/** Most the transaction carrying it may bid: 1 XLM. */
const MAX_TX_FEE = 10_000_000n;
/** A send not delivered after this long may be tried again. */
export const RESEND_AFTER_MS = 10 * 60_000;

export type ProveAnswer =
  | { status: "proven" }
  | {
      status: "sent";
      hash: string;
      /** False when the network never confirmed it: it may or may not have gone through. */
      confirmed: boolean;
    };

/** A proof the operator will not send, or cannot right now. */
export class ProveRefused extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ProveRefused";
  }
}

export interface Attempt {
  hash: string;
  confirmed: boolean;
  at: number;
  /** Sent early because Axelar reported the one before as failed: the next waits out the window. */
  early: boolean;
}

export interface ProveDeps {
  /** Whether Ethereum already holds the receipt. Throws when it cannot tell. */
  proven(id: bigint): Promise<boolean>;
  receiptExists(id: bigint): Promise<boolean>;
  /** Whether Axelar reports that the message sent in `hash` failed. */
  failed(hash: string): Promise<boolean>;
  /** The gas to pay Axelar, in stroops. */
  gas(): Promise<bigint>;
  /** Sign and submit. `signed` must be called with the hash before anything is submitted. */
  send(id: bigint, gas: bigint, signed: (hash: string) => void): Promise<void>;
  certainlyNotSent(e: unknown): boolean;
  /** The operator's one-at-a-time lane. */
  serial<T>(fn: () => Promise<T>): Promise<T>;
  /** Gas paid this hour by this server instance. */
  budget: Budget;
  /** The latest send for each id, remembered by this server instance. */
  sends: Map<string, Attempt>;
  now(): number;
}

const sent = ({ hash, confirmed }: Attempt): ProveAnswer => ({ status: "sent", hash, confirmed });

async function price(io: ProveDeps): Promise<bigint> {
  const gas = await io.gas().catch(() => {
    throw new ProveRefused(503, "Axelar did not give a price just now. Try again shortly.");
  });
  if (gas <= 0n || gas > MAX_PROOF_GAS)
    throw new ProveRefused(503, "Axelar's price is above what this demo will pay right now.");
  return gas;
}

async function pay(io: ProveDeps, id: bigint, gas: bigint, early: boolean): Promise<ProveAnswer> {
  const release = io.budget.reserve(gas);
  if (!release)
    throw new ProveRefused(503, "This hour's allowance for proofs is used up. Try again later.");
  const key = id.toString();
  // Set by `signed`: without it nothing can have left this server.
  let attempt: Attempt | null = null;
  try {
    await io.send(id, gas, (hash) => {
      attempt = { hash, confirmed: false, at: io.now(), early };
      io.sends.set(key, attempt);
    });
  } catch (e) {
    if (attempt && !io.certainlyNotSent(e)) return sent(attempt);
    io.sends.delete(key);
    release();
    throw e;
  }
  const done = io.sends.get(key)!;
  done.confirmed = true;
  return sent(done);
}

function prune(io: ProveDeps): void {
  if (io.sends.size < 1000) return;
  for (const [key, a] of io.sends) if (io.now() - a.at >= RESEND_AFTER_MS) io.sends.delete(key);
}

/** The send for `id` that still stands in the way of another. */
function recentSend(io: ProveDeps, id: bigint): Attempt | undefined {
  const last = io.sends.get(id.toString());
  return last && io.now() - last.at < RESEND_AFTER_MS ? last : undefined;
}

export async function proveReceipt(id: bigint, io: ProveDeps): Promise<ProveAnswer> {
  if (await io.proven(id)) return { status: "proven" };
  if (!(await io.receiptExists(id)))
    throw new ProveRefused(404, "There is no receipt with that number on Stellar testnet.");

  // Axelarscan is asked before joining the lane: payments share it and must not wait on that.
  const prior = recentSend(io, id);
  if (prior && (prior.early || !(await io.failed(prior.hash)))) return sent(prior);
  const gas = await price(io);

  // In the lane, so requests for one id that arrive together send once.
  return io.serial(async () => {
    const last = recentSend(io, id);
    // Only the send seen to have failed may be replaced, and only by one of them.
    if (last && last.hash !== prior?.hash) return sent(last);
    prune(io);
    return pay(io, id, gas, last !== undefined);
  });
}

// ---- what the operator will sign --------------------------------------------

export interface ProofTarget {
  /** The deployed receipt_sender and ReceiptProof. */
  sender: string;
  proof: string;
}

type Call = [contract: string, fn: string, args: unknown[]];

function matches(value: unknown, want: unknown): boolean {
  if (want === ANY_BYTES) return value instanceof Uint8Array && value.length > 0;
  if (value instanceof Uint8Array) return want === NO_BYTES && value.length === 0;
  if (typeof want === "object" && want !== null) {
    const got = value as Record<string, unknown>;
    const keys = Object.keys(want);
    return (
      typeof got === "object" &&
      got !== null &&
      Object.keys(got).length === keys.length &&
      keys.every((k) => matches(got[k], (want as Record<string, unknown>)[k]))
    );
  }
  return value === want;
}

const ANY_BYTES = Symbol("any bytes");
const NO_BYTES = Symbol("no bytes");

/** `node` authorizes exactly the call `want` and `children` calls under it. */
function only(node: xdr.SorobanAuthorizedInvocation, want: Call, children: number): boolean {
  if (node.function.type !== "sorobanAuthorizedFunctionTypeContractFn") return false;
  const call = node.function.contractFn;
  const [contract, fn, args] = want;
  return (
    Address.fromScAddress(call.contractAddress).toString() === contract &&
    call.functionName.toString() === fn &&
    call.args.length === args.length &&
    call.args.every((a, i) => matches(scValToNative(a), args[i])) &&
    node.subInvocations.length === children
  );
}

/**
 * The source account's signature covers its whole authorization tree, so the tree is checked: `send`,
 * under it the gas payment, under that one XLM transfer of exactly the gas, and nothing else.
 */
function authorizesOnlyGas(
  entries: xdr.SorobanAuthorizationEntry[],
  operator: string,
  id: bigint,
  gas: bigint,
  to: ProofTarget,
): boolean {
  const [entry, ...others] = entries;
  if (!entry || others.length > 0) return false;
  if (entry.credentials.type !== "sorobanCredentialsSourceAccount") return false;
  const root = entry.rootInvocation;
  const pay = root.subInvocations[0];
  const transfer = pay?.subInvocations[0];
  if (!pay || !transfer) return false;

  const { gasService, gasToken } = AXELAR.stellar;
  const { chain } = AXELAR.ethereum;
  const payment = { address: gasToken, amount: gas };
  const payArgs = [to.sender, chain, to.proof, ANY_BYTES, operator, payment, NO_BYTES];
  return (
    only(root, [to.sender, "send", [operator, id, gas]], 1) &&
    only(pay, [gasService, "pay_gas", payArgs], 1) &&
    only(transfer, [gasToken, "transfer", [operator, gasService, gas]], 0)
  );
}

/**
 * The operator's signature on `receipt_sender.send` of receipt `id`, itself the payer, and nothing
 * else. `signed` gets the transaction's hash.
 */
export function proveSigner(
  op: Signer,
  id: bigint,
  to: ProofTarget,
  signed: (hash: string) => void,
): Signer {
  return {
    address: op.address,
    signTransaction: async (envelope, opts) => {
      const { call, tx } = contractCall(TESTNET, envelope);
      const invoke = tx.operations[0]!;
      const auth = invoke.type === "invokeHostFunction" ? (invoke.auth ?? []) : [];
      const [payer, receipt, gas] = call.args;
      if (
        call.source !== op.address ||
        call.contract !== to.sender ||
        call.fn !== "send" ||
        call.args.length !== 3 ||
        payer !== op.address ||
        receipt !== id ||
        typeof gas !== "bigint" ||
        gas <= 0n ||
        gas > MAX_PROOF_GAS ||
        call.fee > MAX_TX_FEE ||
        !authorizesOnlyGas(auth, op.address, id, gas, to)
      )
        throw new ProveRefused(503, "The operator will not sign this proof.");
      const result = await op.signTransaction(envelope, opts);
      const signedTx = TransactionBuilder.fromXDR(result.signedTxXdr, TESTNET.passphrase);
      signed(Buffer.from(signedTx.hash()).toString("hex"));
      return result;
    },
  };
}
