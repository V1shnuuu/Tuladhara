// Sponsorship: an account that holds no XLM can still exist and act.
//
// - `sponsoredAccount` creates an account whose reserve is paid by a sponsor
//   (CAP-33 sponsored reserves), starting balance 0.
// - `feeBump` wraps a transaction the account signed in a fee bump paid by the
//   sponsor (CAP-15), so the account never pays fees either.
//
// The client builds and signs; the sponsor checks the exact shape with
// `checkSponsoredAccount` / `contractCall` before adding its signature.

import {
  Account,
  Address,
  BASE_FEE,
  FeeBumpTransaction,
  Operation,
  rpc,
  scValToNative,
  Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import type { Signer } from "./chain.js";
import type { NetworkConfig } from "./network.js";

/** Why a sponsor declines a transaction. */
export class SponsorRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SponsorRefused";
  }
}

/** How long a sponsored transaction may wait for the sponsor's signature. */
export const SPONSOR_TIMEOUT_SECS = 120;

/** The unsigned transaction `sponsoredAccount` signs: three operations, nothing else. */
export function sponsoredAccountTx(
  net: NetworkConfig,
  sponsor: Account,
  address: string,
): Transaction {
  return new TransactionBuilder(sponsor, { fee: BASE_FEE, networkPassphrase: net.passphrase })
    .addOperation(Operation.beginSponsoringFutureReserves({ sponsoredId: address }))
    .addOperation(Operation.createAccount({ destination: address, startingBalance: "0" }))
    .addOperation(Operation.endSponsoringFutureReserves({ source: address }))
    .setTimeout(SPONSOR_TIMEOUT_SECS)
    .build();
}

/**
 * Client side: a transaction from `sponsor` that creates `account` with its
 * reserve sponsored and a zero balance, signed by `account`.
 */
export async function sponsoredAccount(
  net: NetworkConfig,
  sponsor: string,
  account: Signer,
): Promise<string> {
  const source = await new rpc.Server(net.rpcUrl).getAccount(sponsor);
  const tx = sponsoredAccountTx(net, source, account.address);
  const { signedTxXdr } = await account.signTransaction(tx.toXDR(), {
    networkPassphrase: net.passphrase,
    address: account.address,
  });
  return signedTxXdr;
}

function parse(net: NetworkConfig, envelope: string): Transaction {
  let tx: Transaction | FeeBumpTransaction;
  try {
    tx = TransactionBuilder.fromXDR(envelope, net.passphrase);
  } catch {
    throw new SponsorRefused("Not a transaction for this network.");
  }
  if (tx instanceof FeeBumpTransaction) throw new SponsorRefused("Already fee-bumped.");
  return tx;
}

function expiresSoon(tx: Transaction, nowSecs: number): boolean {
  const max = Number(tx.timeBounds?.maxTime ?? 0);
  return max > nowSecs && max <= nowSecs + SPONSOR_TIMEOUT_SECS + 30;
}

/**
 * Sponsor side: accept only the exact three operations `sponsoredAccount`
 * builds, from `sponsor`, at the base fee. Returns the account to create.
 */
export function checkSponsoredAccount(
  net: NetworkConfig,
  envelope: string,
  sponsor: string,
  nowSecs = Math.floor(Date.now() / 1000),
): { account: string; tx: Transaction } {
  const tx = parse(net, envelope);
  if (tx.source !== sponsor) throw new SponsorRefused("The sponsor must be the source.");
  if (Number(tx.fee) > Number(BASE_FEE) * 3) throw new SponsorRefused("Fee above the base fee.");
  if (!expiresSoon(tx, nowSecs)) throw new SponsorRefused("Needs a short time limit.");
  const [begin, create, end, ...rest] = tx.operations;
  if (
    rest.length > 0 ||
    begin?.type !== "beginSponsoringFutureReserves" ||
    create?.type !== "createAccount" ||
    end?.type !== "endSponsoringFutureReserves"
  )
    throw new SponsorRefused("Only account creation can be sponsored.");
  const account = begin.sponsoredId;
  if (
    (begin.source ?? sponsor) !== sponsor ||
    (create.source ?? sponsor) !== sponsor ||
    create.destination !== account ||
    Number(create.startingBalance) !== 0 ||
    end.source !== account
  )
    throw new SponsorRefused("Only account creation can be sponsored.");
  return { account, tx };
}

export interface ContractCall {
  /** The account that signed and would pay, without a sponsor. */
  source: string;
  contract: string;
  fn: string;
  args: unknown[];
  fee: bigint;
  /** Whether any authorization rides on the source account's signature. */
  sourceAuth: boolean;
  /** Addresses whose own signatures are in the auth entries. */
  authorizers: string[];
}

/** Sponsor side: what a single-operation contract invocation calls. */
export function contractCall(
  net: NetworkConfig,
  envelope: string,
): { call: ContractCall; tx: Transaction } {
  const tx = parse(net, envelope);
  const [op, ...rest] = tx.operations;
  if (rest.length > 0 || op?.type !== "invokeHostFunction")
    throw new SponsorRefused("Only one contract call can be sponsored.");
  if ((op.source ?? tx.source) !== tx.source)
    throw new SponsorRefused("The call must come from the signer.");
  if (op.func.type !== "hostFunctionTypeInvokeContract")
    throw new SponsorRefused("Only contract calls can be sponsored.");
  const invoke = op.func.invokeContract;
  let sourceAuth = false;
  const authorizers: string[] = [];
  for (const entry of op.auth ?? []) {
    const c = entry.credentials;
    if (c.type === "sorobanCredentialsSourceAccount") sourceAuth = true;
    else if (c.type === "sorobanCredentialsAddress")
      authorizers.push(Address.fromScAddress(c.address.address).toString());
    else if (c.type === "sorobanCredentialsAddressV2")
      authorizers.push(Address.fromScAddress(c.addressV2.address).toString());
    else throw new SponsorRefused("Delegated authorization cannot be sponsored.");
  }
  return {
    tx,
    call: {
      source: tx.source,
      contract: Address.fromScAddress(invoke.contractAddress).toString(),
      fn: invoke.functionName.toString(),
      args: invoke.args.map((a: xdr.ScVal) => scValToNative(a) as unknown),
      fee: BigInt(tx.fee),
      sourceAuth,
      authorizers,
    },
  };
}

function resourceFee(tx: Transaction): bigint {
  const env = tx.toEnvelope();
  if (env.type !== "envelopeTypeTx") return 0n;
  const ext = env.v1.tx.ext;
  return ext.type === "sorobanData" ? ext.sorobanData.resourceFee : 0n;
}

/** Wrap `inner` in a fee bump paid and signed by `sponsor`, bidding what `inner` bid. */
export async function feeBump(
  net: NetworkConfig,
  inner: Transaction,
  sponsor: Signer,
): Promise<FeeBumpTransaction> {
  const ops = BigInt(Math.max(1, inner.operations.length));
  const inclusion = (BigInt(inner.fee) - resourceFee(inner) + ops - 1n) / ops;
  const base = inclusion > BigInt(BASE_FEE) ? inclusion : BigInt(BASE_FEE);
  const bump = TransactionBuilder.buildFeeBumpTransaction(
    sponsor.address,
    base.toString(),
    inner,
    net.passphrase,
  );
  return coSign(net, bump, sponsor) as Promise<FeeBumpTransaction>;
}

/** Add `signer`'s signature, keeping the ones already there. */
export async function coSign(
  net: NetworkConfig,
  tx: Transaction | FeeBumpTransaction,
  signer: Signer,
): Promise<Transaction | FeeBumpTransaction> {
  const { signedTxXdr } = await signer.signTransaction(tx.toXDR(), {
    networkPassphrase: net.passphrase,
    address: signer.address,
  });
  return TransactionBuilder.fromXDR(signedTxXdr, net.passphrase);
}

/** Submit through Soroban RPC and wait for the ledger. Returns the hash. */
export async function sendAndWait(
  net: NetworkConfig,
  tx: Transaction | FeeBumpTransaction,
): Promise<string> {
  return (await sendAndWaitResult(net, tx)).hash;
}

/** Submit through Soroban RPC and wait for the ledger. Returns the hash and a contract call's return value. */
export async function sendAndWaitResult(
  net: NetworkConfig,
  tx: Transaction | FeeBumpTransaction,
): Promise<{ hash: string; returnValue: xdr.ScVal | undefined }> {
  const server = new rpc.Server(net.rpcUrl);
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER")
    throw new Error(`the network refused the transaction (${sent.status})`);
  for (let i = 0; i < 40; i++) {
    const got = await server.getTransaction(sent.hash);
    if (got.status === rpc.Api.GetTransactionStatus.SUCCESS)
      return { hash: sent.hash, returnValue: got.returnValue };
    if (got.status === rpc.Api.GetTransactionStatus.FAILED)
      throw new Error(`transaction ${sent.hash} failed`);
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`transaction ${sent.hash} was not confirmed in time`);
}

/** Run one Soroban operation with `signer` as source and fee payer, and wait for it. */
export async function submitOperation(
  net: NetworkConfig,
  signer: Signer,
  op: xdr.Operation,
): Promise<{ hash: string; returnValue: xdr.ScVal | undefined }> {
  const server = new rpc.Server(net.rpcUrl);
  const source = await server.getAccount(signer.address);
  const tx = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: net.passphrase })
    .addOperation(op)
    .setTimeout(60)
    .build();
  const prepared = await server.prepareTransaction(tx);
  return sendAndWaitResult(net, await coSign(net, prepared, signer));
}

/**
 * Rebuild a single-operation Soroban call for `source` at its current
 * sequence, keeping the operation (with any signed auth entries), its
 * resources and its fee. Auth signatures cover the call, not the envelope, so
 * a sponsor can do this when its sequence moved on while someone was signing.
 * Envelope signatures are dropped: sign the result.
 */
export function rebuildForSource(
  net: NetworkConfig,
  tx: Transaction,
  source: Account,
): Transaction {
  const env = tx.toEnvelope();
  if (env.type !== "envelopeTypeTx") throw new SponsorRefused("Not a transaction to rebuild.");
  const inner = env.v1.tx;
  const [op, ...rest] = inner.operations;
  if (!op || rest.length > 0) throw new SponsorRefused("Only one operation can be rebuilt.");
  const builder = new TransactionBuilder(source, {
    fee: (BigInt(tx.fee) - resourceFee(tx)).toString(),
    networkPassphrase: net.passphrase,
  })
    .addOperation(op)
    .setTimeout(SPONSOR_TIMEOUT_SECS);
  if (inner.ext.type === "sorobanData") builder.setSorobanData(inner.ext.sorobanData);
  return builder.build();
}
