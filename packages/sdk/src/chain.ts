import { contract, Keypair, rpc } from "@stellar/stellar-sdk";
import { Client as RemittanceClient, type Remittance } from "@tuladhara/bindings-remittance";
import { Client as ReceiptsClient, type Receipt } from "@tuladhara/bindings-receipts";
import { Client as RateGuardClient } from "@tuladhara/bindings-rate-guard";
import { mapLimit, retryBusy } from "./limit.js";
import { asContractError, ContractError, CONTRACT_ERRORS } from "./errors.js";
import type { Deployment, NetworkConfig } from "./network.js";

/** Anything that can sign a transaction for one address: a keypair, a browser wallet, ... */
export interface Signer {
  address: string;
  signTransaction: contract.SignTransaction;
}

export function keypairSigner(keypair: Keypair, passphrase: string): Signer {
  const { signTransaction } = contract.basicNodeSigner(keypair, passphrase);
  return { address: keypair.publicKey(), signTransaction };
}

export type RemittanceState = Remittance["state"]["tag"];

export interface RemittanceView extends Omit<Remittance, "state"> {
  state: RemittanceState;
}

export type ReceiptView = Omit<Receipt, "basis"> & { basis: Receipt["basis"]["tag"] };

export interface Sent<T> {
  value: T;
  hash: string;
}

type ResultLike<T> = { isErr(): boolean; unwrap(): T; unwrapErr(): { message: string } };
type Unwrapped<T> = T extends { isErr(): boolean; unwrap(): infer U } ? U : T;

function isResult(v: unknown): v is ResultLike<unknown> {
  return (
    typeof v === "object" && v !== null && typeof (v as { isErr?: unknown }).isErr === "function"
  );
}

/** Unwrap a contract Result, turning an Err into a ContractError by its spec name. */
export function unwrapResult<T>(value: T, codeRange: [number, number] = [301, 399]): Unwrapped<T> {
  if (!isResult(value)) return value as Unwrapped<T>;
  if (!value.isErr()) return value.unwrap() as Unwrapped<T>;
  const name = value.unwrapErr().message;
  const entry = Object.entries(CONTRACT_ERRORS).find(
    ([code, e]) => e.name === name && Number(code) >= codeRange[0] && Number(code) <= codeRange[1],
  );
  if (!entry) throw new Error(`contract error ${name}`);
  throw new ContractError(Number(entry[0]), name, entry[1].message);
}

async function submit<T>(tx: contract.AssembledTransaction<T>): Promise<Sent<Unwrapped<T>>> {
  const sim = tx.simulation;
  if (sim && rpc.Api.isSimulationError(sim)) throw asContractError(new Error(sim.error));
  // A contract that returns Err during simulation is refused before anything is signed.
  unwrapResult(tx.result);
  let sent: contract.SentTransaction<T>;
  try {
    sent = await tx.signAndSend();
  } catch (e) {
    throw asContractError(e);
  }
  return { value: unwrapResult(sent.result), hash: sent.sendTransactionResponse?.hash ?? "" };
}

function stateView(r: Remittance): RemittanceView {
  return { ...r, state: r.state.tag };
}

export interface OpenParams {
  recipient: string;
  usdcStroops: bigint;
  quotedMinor: bigint;
  maxSpreadBps: number;
  minimumMinor: bigint;
  /** Unix seconds. */
  quoteExpiresAt: number;
  quoteId: string;
}

/** Typed access to the deployed Tuladhara contracts. */
export class Tuladhara {
  constructor(
    readonly net: NetworkConfig,
    readonly deployment: Deployment,
  ) {}

  get local(): string {
    return this.deployment.params.corridor.local;
  }

  private options(contractId: string, signer?: Signer): contract.ClientOptions {
    return {
      contractId,
      rpcUrl: this.net.rpcUrl,
      networkPassphrase: this.net.passphrase,
      ...(signer ? { publicKey: signer.address, signTransaction: signer.signTransaction } : {}),
    };
  }

  remittance(signer?: Signer): RemittanceClient {
    return new RemittanceClient(this.options(this.deployment.contracts.remittance, signer));
  }

  /**
   * A remittance client that simulates with `source` as the transaction's
   * source but signs nothing: for calls a sponsor submits and pays for while
   * someone else (a passkey wallet) authorizes.
   */
  remittanceFrom(source: string): RemittanceClient {
    return new RemittanceClient({
      ...this.options(this.deployment.contracts.remittance),
      publicKey: source,
    });
  }

  receipts(): ReceiptsClient {
    return new ReceiptsClient(this.options(this.deployment.contracts.receipts));
  }

  rateGuard(): RateGuardClient {
    return new RateGuardClient(this.options(this.deployment.contracts.rateGuard));
  }

  // ---- writes -------------------------------------------------------------

  private openArgs(sender: string, p: OpenParams) {
    return {
      sender,
      recipient: p.recipient,
      local: this.local,
      usdc_amount: p.usdcStroops,
      quoted_local_minor: p.quotedMinor,
      max_spread_bps: BigInt(p.maxSpreadBps),
      guaranteed_min_local_minor: p.minimumMinor,
      quote_expires_at: BigInt(p.quoteExpiresAt),
      gaian_quote_id: p.quoteId,
    };
  }

  async open(sender: Signer, p: OpenParams): Promise<Sent<bigint>> {
    return submit(await this.remittance(sender).open(this.openArgs(sender.address, p)));
  }

  // Unsent calls for a sponsor (`source`) to submit while `sender`, a smart
  // wallet, authorizes them: see signWithPasskey.
  openFrom(source: string, sender: string, p: OpenParams) {
    return this.remittanceFrom(source).open(this.openArgs(sender, p));
  }

  fundFrom(source: string, sender: string, id: bigint) {
    return this.remittanceFrom(source).fund({ sender, id });
  }

  refundFrom(source: string, id: bigint) {
    return this.remittanceFrom(source).refund_unpaid({ id });
  }

  /** The recipient's delivery confirmation, with another account as source (a passkey wallet's sponsor). */
  attestFrom(source: string, recipient: string, id: bigint, deliveredMinor: bigint) {
    return this.remittanceFrom(source).attest_delivery({
      recipient,
      id,
      delivered_local_minor: deliveredMinor,
    });
  }

  async attachEscrow(operator: Signer, id: bigint): Promise<Sent<string>> {
    return submit(
      await this.remittance(operator).attach_escrow({ operator: operator.address, id }),
    );
  }

  async fund(sender: Signer, id: bigint): Promise<Sent<null>> {
    return submit(await this.remittance(sender).fund({ sender: sender.address, id }));
  }

  async markPaid(
    operator: Signer,
    id: bigint,
    orderId: string,
    paidMinor: bigint,
  ): Promise<Sent<null>> {
    return submit(
      await this.remittance(operator).mark_paid({
        operator: operator.address,
        id,
        gaian_order_id: orderId,
        paid_local_minor: paidMinor,
      }),
    );
  }

  async attestDelivery(recipient: Signer, id: bigint, deliveredMinor: bigint): Promise<Sent<null>> {
    return submit(
      await this.remittance(recipient).attest_delivery({
        recipient: recipient.address,
        id,
        delivered_local_minor: deliveredMinor,
      }),
    );
  }

  /**
   * Simulate and sign `attest_delivery` as the recipient without sending it,
   * for a sponsor to wrap in a fee bump (see `feeBump`). The recipient needs
   * no XLM. Contract refusals surface here, before anything is signed.
   */
  async signAttestDelivery(recipient: Signer, id: bigint, deliveredMinor: bigint): Promise<string> {
    const tx = await this.remittance(recipient).attest_delivery({
      recipient: recipient.address,
      id,
      delivered_local_minor: deliveredMinor,
    });
    const sim = tx.simulation;
    if (sim && rpc.Api.isSimulationError(sim)) throw asContractError(new Error(sim.error));
    unwrapResult(tx.result);
    try {
      await tx.sign();
    } catch (e) {
      throw asContractError(e);
    }
    if (!tx.signed) throw new Error("attest_delivery was not signed");
    return tx.signed.toXDR();
  }

  /** Anyone may call; `caller` only pays the fee. */
  async finalize(caller: Signer, id: bigint): Promise<Sent<null>> {
    return submit(await this.remittance(caller).finalize({ id }));
  }

  async finalizeUnchallenged(caller: Signer, id: bigint): Promise<Sent<null>> {
    return submit(await this.remittance(caller).finalize_unchallenged({ id }));
  }

  async refundUnpaid(caller: Signer, id: bigint): Promise<Sent<null>> {
    return submit(await this.remittance(caller).refund_unpaid({ id }));
  }

  async refundDisputed(caller: Signer, id: bigint): Promise<Sent<null>> {
    return submit(await this.remittance(caller).refund_disputed({ id }));
  }

  async resolve(
    arbiter: Signer,
    id: bigint,
    toSender: bigint,
    toOperator: bigint,
  ): Promise<Sent<null>> {
    return submit(
      await this.remittance(arbiter).resolve({
        arbiter: arbiter.address,
        id,
        to_sender: toSender,
        to_operator: toOperator,
      }),
    );
  }

  // ---- reads --------------------------------------------------------------

  async get(id: bigint): Promise<RemittanceView> {
    return stateView(unwrapResult((await this.remittance().get({ id })).result));
  }

  /** What the rate guard says the market pays for `usdcStroops`, read live from the oracle. */
  async market(
    usdcStroops: bigint,
  ): Promise<{ marketMinor: bigint; price: bigint; timestamp: number }> {
    const tx = await this.rateGuard().evaluate({
      local: this.local,
      usdc_amount: usdcStroops,
      candidate_local_minor: 0n,
    });
    const e = unwrapResult(tx.result, [101, 199]);
    return {
      marketMinor: e.oracle_local_minor,
      price: e.oracle_price,
      timestamp: Number(e.oracle_timestamp),
    };
  }

  async count(): Promise<bigint> {
    return (await this.remittance().count()).result;
  }

  async receipt(id: bigint): Promise<ReceiptView> {
    const r = unwrapResult((await this.receipts().get({ id })).result, [201, 299]);
    return { ...r, basis: r.basis.tag };
  }

  /** Most recent receipts for the corridor, newest first. */
  async recentReceipts(limit = 50): Promise<ReceiptView[]> {
    return mapLimit(await this.recentReceiptIds(limit), 4, (id) =>
      retryBusy(() => this.receipt(id)),
    );
  }

  /** Ids of the most recent receipts for the corridor, newest first. */
  async recentReceiptIds(limit = 50): Promise<bigint[]> {
    const ids = await retryBusy(
      async () => (await this.receipts().recent({ local: this.local })).result,
    );
    return [...ids].reverse().slice(0, limit);
  }

  async stats(): Promise<{ count: bigint; totalUsdc: bigint; spreadWeightedSum: bigint }> {
    const s = (await this.receipts().stats({ local: this.local })).result;
    return { count: s.count, totalUsdc: s.total_usdc, spreadWeightedSum: s.spread_weighted_sum };
  }
}
