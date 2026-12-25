import {
  accountExists,
  balances,
  checkSponsoredAccount,
  coSign,
  ContractError,
  contractCall,
  contractWasmHash,
  deployPasskeyWallet,
  estimateFeeStroops,
  feeBump,
  feeWithMargin,
  findDelivery,
  isMinted,
  keypairSigner,
  mintAndForward,
  rebuildForSource,
  sendAndWait,
  sendAndWaitResult,
  simulatedOrderId,
  SponsorRefused,
  submitOperation,
  tokenBalance,
  toStroops,
  transferToken,
  waitForAttestation,
  type Signer,
} from "@tuladhara/sdk";
import {
  type Account,
  Address,
  Contract,
  extractBaseAddress,
  Keypair,
  nativeToScVal,
  rpc,
  scValToNative,
  StrKey,
} from "@stellar/stellar-sdk";
import { MintRefused, mintBurn, mintSigner, type CctpAnswer } from "./cctpMint";
import { DEPLOYMENT, tuladhara, TESTNET } from "./chain";
import { CONTRACTS, NETWORK } from "./config";
import { fystackConfig } from "./fystack";
import { SettleRefused, settleWithFystack } from "./fystackPayout";
import { gaianConfig } from "./gaian";
import { Budget, certainlyNotSent, freshEnough } from "./guard";
import { parsePromptPay } from "./promptpay";
import { readProof } from "./proofRead";
import {
  proveReceipt,
  proveSigner,
  ProveRefused,
  type Attempt,
  type ProveAnswer,
} from "./proveSend";
import { checkPayoutProof, type PayoutProof } from "./qrCommit";

// The payout operator runs here, server side, with OPERATOR_SECRET_KEY from
// .env.local. Until the payout partner (Gaian) is connected, "payout" reports
// the quoted amount as paid; every on-chain check (pay window, guarantee,
// spread at payment time) still runs in the contract.

export type OperatorAction = "attach" | "payout" | "finalize";

/** A request the operator declines before touching the network. */
export class Refused extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** The caller can rebuild its request and send it again. */
    readonly retry = false,
  ) {
    super(message);
    this.name = "Refused";
  }
}

// Every transaction with the operator as source uses its next sequence
// number, so they go out one at a time: in parallel, two would be built with
// the same number and the network would drop one. Fee bumps do not use it.
let lane: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = lane.then(fn, fn);
  lane = run.catch(() => undefined);
  return run;
}

async function operatorAccount(address: string): Promise<Account> {
  return new rpc.Server(TESTNET.rpcUrl).getAccount(address);
}

let signer: Signer | null | undefined;

export function operator(): Signer | null {
  if (signer !== undefined) return signer;
  const secret = process.env.OPERATOR_SECRET_KEY;
  if (!secret) return (signer = null);
  const kp = Keypair.fromSecret(secret);
  if (kp.publicKey() !== DEPLOYMENT.accounts.operator)
    throw new Error("OPERATOR_SECRET_KEY is not the deployed operator account");
  return (signer = keypairSigner(kp, TESTNET.passphrase));
}

/** Below this many XLM the operator stops taking new work instead of failing mid-transfer. */
function minXlm(): bigint {
  const v = Number(process.env.OPERATOR_MIN_XLM ?? "100");
  return BigInt(Math.max(0, Math.floor(Number.isFinite(v) ? v : 100))) * 10_000_000n;
}

let fuel: { at: number; xlm: bigint } | null = null;

async function operatorXlm(): Promise<bigint> {
  if (fuel && Date.now() - fuel.at < 60_000) return fuel.xlm;
  const { xlm } = await balances(TESTNET, DEPLOYMENT, DEPLOYMENT.accounts.operator);
  fuel = { at: Date.now(), xlm };
  return xlm;
}

export interface OperatorStatus {
  enabled: boolean;
  /** Why testnet transfers are paused, if they are. */
  paused: string | null;
  operator: string;
  remittance: string;
}

export async function operatorStatus(): Promise<OperatorStatus> {
  const base = { operator: DEPLOYMENT.accounts.operator, remittance: CONTRACTS.remittance };
  if (operator() === null)
    return {
      ...base,
      enabled: false,
      paused: "Testnet payouts are not configured on this server.",
    };
  try {
    if ((await operatorXlm()) < minXlm())
      return {
        ...base,
        enabled: false,
        paused: "The testnet operator is out of fees. Try the instant preview.",
      };
  } catch {
    // Horizon unreachable: report enabled and let each step fail on its own.
  }
  return { ...base, enabled: true, paused: null };
}

export interface ActionResult {
  hash: string;
  state: string;
  escrow?: string | undefined;
  paidMinor?: string | undefined;
  /** The order id recorded on chain for the payout; a simulated one starts with SIMULATED_ORDER_PREFIX. */
  orderId?: string | undefined;
}

export function runOperator(
  action: OperatorAction,
  id: bigint,
  proof: PayoutProof | null = null,
): Promise<ActionResult> {
  return serial(() => operate(action, id, proof));
}

/**
 * A payout goes only where the sender chose (ADR-010): the request must carry the QR and salt that
 * hash to the commitment recorded when the payment was opened. A payment opened without a commitment
 * can only be paid while the payout is simulated, because nothing is sent to anyone.
 */
async function assertPayoutRecipient(committed: string, proof: PayoutProof | null): Promise<void> {
  const check = await checkPayoutProof(committed, proof);
  if (check === "mismatch")
    throw new Refused(403, "This payout request does not match the recipient the sender chose.");
  if (check === "not-committed") {
    if (gaianConfig() !== null)
      throw new Refused(
        409,
        "This payment was opened without a recipient commitment, so the payout partner cannot pay it.",
      );
    return;
  }
  if (!proof || !parsePromptPay(proof.qr).ok)
    throw new Refused(400, "That is not a valid PromptPay QR.");
}

async function operate(
  action: OperatorAction,
  id: bigint,
  proof: PayoutProof | null,
): Promise<ActionResult> {
  const op = operator();
  if (!op) throw new Refused(503, "Testnet payouts are not configured on this server.");
  if ((await operatorXlm().catch(() => minXlm())) < minXlm())
    throw new Refused(503, "The testnet operator is out of fees. Try the instant preview.");
  const t = tuladhara();
  const r = await t.get(id);
  switch (action) {
    case "attach": {
      if (r.state !== "Opened")
        throw new ContractError(301, "BadState", "This payment already has an escrow.");
      if (!freshEnough(r.opened_at, Math.floor(Date.now() / 1000)))
        throw new Refused(409, "This payment was opened too long ago. Start a new one.");
      const sent = await t.attachEscrow(op, id);
      fuel = null;
      return { hash: sent.hash, state: "EscrowReady", escrow: sent.value };
    }
    case "payout": {
      if (r.state !== "Funded")
        throw new ContractError(301, "BadState", "This payment is not waiting for a payout.");
      await assertPayoutRecipient(r.gaian_quote_id, proof);
      // With a Fystack MPC wallet configured it sends the USDC leg first; nothing is marked paid
      // unless that transaction is confirmed on the ledger. The baht leg stays simulated.
      const fystackCfg = fystackConfig(DEPLOYMENT.external.usdcIssuer);
      let orderId: string;
      if (fystackCfg) {
        try {
          orderId = await settleWithFystack(
            fystackCfg,
            id,
            r.usdc_amount,
            BigInt(DEPLOYMENT.params.maxUsdcAmount),
            { network: NETWORK.name, contract: CONTRACTS.remittance },
          );
        } catch (e) {
          if (e instanceof SettleRefused) throw new Refused(e.status, e.message);
          throw e;
        }
      } else {
        orderId = simulatedOrderId(id, Date.now());
      }
      const sent = await t.markPaid(op, id, orderId, r.quoted_local_minor);
      fuel = null;
      return {
        hash: sent.hash,
        state: "Paid",
        paidMinor: r.quoted_local_minor.toString(),
        orderId,
      };
    }
    case "finalize": {
      if (r.state !== "Delivered")
        throw new ContractError(301, "BadState", "This payment is not waiting to be finalized.");
      const sent = await t.finalize(op, id);
      fuel = null;
      return { hash: sent.hash, state: "Finalized" };
    }
  }
}

// ---- sponsorship -----------------------------------------------------------
// The family's account holds no XLM: the operator sponsors its reserve when it
// is created, and pays the fee for its one transaction, the delivery
// confirmation, with a fee bump. Each request is checked for its exact shape
// before the operator signs anything.

/** The most a sponsored confirmation may bid: 1 XLM. They cost about 0.02. */
const MAX_SPONSORED_FEE = 10_000_000n;

function ready(): Signer {
  const op = operator();
  if (!op) throw new Refused(503, "Testnet payouts are not configured on this server.");
  return op;
}

async function fueled(): Promise<void> {
  if ((await operatorXlm().catch(() => minXlm())) < minXlm())
    throw new Refused(503, "The testnet operator is out of fees. Try the instant preview.");
}

function checked<T>(check: () => T): T {
  try {
    return check();
  } catch (e) {
    if (e instanceof SponsorRefused) throw new Refused(400, e.message);
    throw e;
  }
}

/** Create the family's account, its reserve sponsored by the operator, with no XLM in it. */
export async function sponsorAccount(envelope: string): Promise<{ hash: string; account: string }> {
  const op = ready();
  await fueled();
  const { account, tx } = checked(() => checkSponsoredAccount(TESTNET, envelope, op.address));
  if (await accountExists(TESTNET, account)) throw new Refused(409, "This account already exists.");
  // The family signed this envelope, sequence included, so it cannot be rebuilt here.
  const hash = await serial(async () => {
    const current = await operatorAccount(op.address);
    if (BigInt(tx.sequence) !== BigInt(current.sequenceNumber()) + 1n)
      throw new Refused(
        409,
        "The operator's sequence moved on. Build the transaction again.",
        true,
      );
    return sendAndWait(TESTNET, await coSign(TESTNET, tx, op));
  });
  fuel = null;
  return { hash, account };
}

/** Submit the family's signed confirmation, the operator paying the fee. */
export async function sponsorAttest(envelope: string): Promise<{ hash: string; state: string }> {
  const op = ready();
  await fueled();
  const { call, tx } = checked(() => contractCall(TESTNET, envelope));
  if (call.contract !== CONTRACTS.remittance || call.fn !== "attest_delivery")
    throw new Refused(400, "Only a family's delivery confirmation can be sponsored.");
  if (call.fee > MAX_SPONSORED_FEE) throw new Refused(400, "The fee bid is too high to sponsor.");
  const [recipient, id] = call.args;
  if (recipient !== call.source || typeof id !== "bigint")
    throw new Refused(400, "The confirmation must be signed by the recipient it names.");
  const r = await tuladhara().get(id);
  if (r.recipient !== call.source)
    throw new Refused(403, "Only this payment's recipient can confirm it.");
  if (r.state !== "Paid")
    throw new ContractError(301, "BadState", "This payment is not waiting for a confirmation.");
  const hash = await sendAndWait(TESTNET, await feeBump(TESTNET, tx, op));
  fuel = null;
  const after = await tuladhara().get(id);
  return { hash, state: after.state };
}

// ---- passkey wallets (ADR-007) -----------------------------------------------
// The operator deploys one passkey_wallet per passkey, tops it up with test
// USDC (testnet only: a contract cannot buy on the DEX), and is the source and
// fee payer of the remittance calls the passkey authorizes.

/** Most a passkey call may bid: 2 XLM. They cost well under 1. */
const MAX_PASSKEY_FEE = 20_000_000n;
const PASSKEY_CALLS = new Set(["open", "fund", "refund_unpaid", "attest_delivery"]);
const knownWallets = new Set<string>();

async function isPasskeyWallet(address: string): Promise<boolean> {
  if (knownWallets.has(address)) return true;
  if (!/^C[A-Z2-7]{55}$/.test(address) || !DEPLOYMENT.passkeyWalletWasmHash) return false;
  try {
    const ok = (await contractWasmHash(TESTNET, address)) === DEPLOYMENT.passkeyWalletWasmHash;
    if (ok) knownWallets.add(address);
    return ok;
  } catch {
    return false;
  }
}

export async function passkeyDeploy(
  publicKeyHex: string,
): Promise<{ hash: string; wallet: string }> {
  const op = ready();
  await fueled();
  if (!DEPLOYMENT.passkeyWalletWasmHash)
    throw new Refused(503, "Passkey wallets are not deployed here.");
  if (!/^04[0-9a-f]{128}$/i.test(publicKeyHex))
    throw new Refused(400, "Expected a 65-byte uncompressed P-256 key.");
  const publicKey = Uint8Array.from(publicKeyHex.match(/../g)!, (h) => parseInt(h, 16));
  const salt = new Uint8Array(await crypto.subtle.digest("SHA-256", publicKey));
  try {
    const deployed = await serial(() =>
      deployPasskeyWallet(TESTNET, DEPLOYMENT.passkeyWalletWasmHash!, op, publicKey, salt),
    );
    knownWallets.add(deployed.wallet);
    fuel = null;
    return deployed;
  } catch (e) {
    if (/ExistingValue|already exists/i.test(e instanceof Error ? e.message : String(e)))
      throw new Refused(409, "A wallet for this passkey already exists.");
    throw e;
  }
}

// Test USDC handed out per rolling hour. Kept in memory, so it is per server instance.
const topUps = new Budget(toStroops("2000"), 3_600_000);

/** Make sure a passkey wallet holds `usdc`, sending the shortfall from the operator. */
export async function passkeyTopUp(wallet: string, usdc: string): Promise<{ hash: string | null }> {
  const op = ready();
  await fueled();
  if (!(await isPasskeyWallet(wallet)))
    throw new Refused(400, "Only passkey wallets can be topped up.");
  let want: bigint;
  try {
    want = toStroops(usdc);
  } catch {
    throw new Refused(400, "Expected a USDC amount.");
  }
  if (want <= 0n || want > BigInt(DEPLOYMENT.params.maxUsdcAmount))
    throw new Refused(400, "That amount is outside the testnet limit.");
  const token = DEPLOYMENT.external.usdcSac;
  // In the lane, so two requests for one wallet do not both pay its shortfall.
  return serial(async () => {
    const have = await tokenBalance(TESTNET, token, wallet, op.address);
    if (have >= want) return { hash: null };
    const { usdc: operatorUsdc } = await balances(TESTNET, DEPLOYMENT, op.address);
    if ((operatorUsdc ?? 0n) < want - have)
      throw new Refused(503, "The testnet operator is out of test USDC. Try the test wallet.");
    const release = topUps.reserve(want - have);
    if (!release)
      throw new Refused(
        503,
        "Passkey wallets have had this hour's test USDC. Use the test wallet for now.",
      );
    try {
      const hash = await transferToken(TESTNET, token, op, wallet, want - have);
      fuel = null;
      return { hash };
    } catch (e) {
      if (certainlyNotSent(e)) release();
      throw e;
    }
  });
}

/** Submit a remittance call a passkey wallet authorized, the operator as source and fee payer. */
export async function passkeyCall(
  envelope: string,
): Promise<{ hash: string; value: string | null }> {
  const op = ready();
  await fueled();
  const { call, tx } = checked(() => contractCall(TESTNET, envelope));
  if (call.source !== op.address) throw new Refused(400, "The operator must be the source.");
  if (call.contract !== CONTRACTS.remittance || !PASSKEY_CALLS.has(call.fn))
    throw new Refused(
      400,
      "Only opening, funding, refunding or confirming a payment can be sponsored.",
    );
  // The operator's signature must pay the fee and nothing else.
  if (call.sourceAuth || call.authorizers.includes(op.address))
    throw new Refused(400, "The operator does not authorize anything here.");
  if (call.fee > MAX_PASSKEY_FEE) throw new Refused(400, "The fee bid is too high to sponsor.");
  if (call.fn === "attest_delivery") {
    const [recipient, id] = call.args;
    if (
      typeof recipient !== "string" ||
      typeof id !== "bigint" ||
      !(await isPasskeyWallet(recipient)) ||
      !call.authorizers.includes(recipient)
    )
      throw new Refused(400, "The confirmation must be signed by the passkey wallet it names.");
    const r = await tuladhara().get(id);
    if (r.recipient !== recipient)
      throw new Refused(403, "Only this payment's recipient can confirm it.");
    if (r.state !== "Paid") throw new Refused(409, "This payment is not waiting for confirmation.");
  } else if (call.fn !== "refund_unpaid") {
    const sender = call.args[0];
    if (
      typeof sender !== "string" ||
      !(await isPasskeyWallet(sender)) ||
      !call.authorizers.includes(sender)
    )
      throw new Refused(400, "The sender must be a passkey wallet that signed this call.");
  }
  // The passkey signed the call's authorization, not the envelope: rebuild it
  // at the operator's current sequence, which may have moved while it signed.
  const sent = await serial(async () => {
    const fresh = rebuildForSource(TESTNET, tx, await operatorAccount(op.address));
    return sendAndWaitResult(TESTNET, await coSign(TESTNET, fresh, op));
  });
  fuel = null;
  const value = sent.returnValue ? (scValToNative(sent.returnValue) as unknown) : null;
  return { hash: sent.hash, value: typeof value === "bigint" ? value.toString() : null };
}

// ---- USDC from Ethereum (CCTP) ----------------------------------------------
// Anyone may submit a mint and only the burn's own recipient is paid, so the
// operator's part is to pay the fee. It never spends its own USDC here.

/** How long one request waits for Iris, well under the route's limit. */
const IRIS_MS = 8_000;
const mintHashes = new Map<string, string>();

/** Throws unless `recipient` can be paid, so no fee is spent on a mint that would fail. */
async function canReceive(recipient: string): Promise<void> {
  if (StrKey.isValidContract(recipient)) {
    const server = new rpc.Server(TESTNET.rpcUrl);
    const found = await server.getLedgerEntries(new Contract(recipient).getFootprint());
    if (found.entries.length === 0)
      throw new MintRefused(409, "The receiving wallet does not exist on Stellar testnet.");
    return;
  }
  const holder = extractBaseAddress(recipient);
  const trusts =
    (await accountExists(TESTNET, holder)) &&
    (await balances(TESTNET, DEPLOYMENT, holder)).usdc !== null;
  if (!trusts)
    throw new MintRefused(
      409,
      "The receiving account has no USDC trustline on Stellar testnet. Add it, then try again.",
    );
}

export async function cctpMint(burnHash: string): Promise<CctpAnswer> {
  const op = ready();
  try {
    return await mintBurn(burnHash, {
      // One request: the page does the polling.
      attest: (hash) => waitForAttestation(hash, { timeoutMs: IRIS_MS, pollMs: IRIS_MS }),
      isMinted,
      canReceive,
      mint: async (message, attestation) => {
        await fueled();
        const hash = await mintAndForward(message, attestation, mintSigner(op));
        fuel = null;
        return hash;
      },
      serial,
      hashes: mintHashes,
    });
  } catch (e) {
    if (e instanceof MintRefused) throw new Refused(e.status, e.message);
    throw e;
  }
}

// ---- proving a receipt on Ethereum (Axelar) ----------------------------------
// The record is read from the chain by the sender contract; the operator only pays Axelar to carry
// it, at most once at a time per receipt.

// Gas paid to Axelar per rolling hour. Kept in memory, so it is per server instance.
const proofGas = new Budget(toStroops("5"), 3_600_000);
const proofs = new Map<string, Attempt>();

// The only error `get` returns is NotFound; a failed read throws instead.
async function receiptExists(id: bigint): Promise<boolean> {
  return (await tuladhara().receipts().get({ id })).result.isOk();
}

export async function proveOnEthereum(id: bigint): Promise<ProveAnswer> {
  const to = DEPLOYMENT.receiptProof;
  if (!to) throw new Refused(503, "Proofs on Ethereum are not set up here.");
  try {
    return await proveReceipt(id, {
      proven: async (receipt) => (await readProof(to.proof, receipt)) !== null,
      receiptExists,
      failed: async (hash) => (await findDelivery(hash).catch(() => undefined))?.status === "error",
      gas: async () => feeWithMargin(await estimateFeeStroops()),
      send: async (receipt, gas, signed) => {
        const op = ready();
        await fueled();
        const call = new Contract(to.sender).call(
          "send",
          new Address(op.address).toScVal(),
          nativeToScVal(receipt, { type: "u64" }),
          nativeToScVal(gas, { type: "i128" }),
        );
        try {
          await submitOperation(TESTNET, proveSigner(op, receipt, to, signed), call);
        } finally {
          fuel = null;
        }
      },
      certainlyNotSent,
      serial,
      budget: proofGas,
      sends: proofs,
      now: Date.now,
    });
  } catch (e) {
    if (e instanceof ProveRefused) throw new Refused(e.status, e.message);
    throw e;
  }
}
