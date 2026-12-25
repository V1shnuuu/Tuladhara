import { fystackTxHash, payoutKind, type RemittanceView } from "@tuladhara/sdk";
import type { Recipient } from "./promptpay";
import { oracleLocalMinor, spreadBps, usdcToStroops } from "./rate";
import { CORRIDOR, DEMO_SPREAD_BPS, LIMITS } from "./config";

export type Scene =
  "home" | "recipient" | "bridge" | "amount" | "refused" | "review" | "track" | "receipt" | "board";

export const FLOW = [
  "recipient",
  "amount",
  "review",
  "track",
  "receipt",
] as const satisfies readonly Scene[];

export type TransferState =
  | "Opened"
  | "EscrowReady"
  | "Funded"
  | "Paid"
  | "Delivered"
  | "Disputed"
  | "Finalized"
  | "Resolved"
  | "Refunded";

export type DeliveryBasis = "Recipient" | "Optimistic" | "Arbiter";
export type Scenario = "on-time" | "payout-fails";
/** Where a transfer runs: real contracts on Stellar testnet, or a timed in-browser preview. */
export type Mode = "testnet" | "preview";

export interface ChainInfo {
  /** Remittance id in the contract, once `open` has confirmed. */
  id: bigint | null;
  escrow: string | null;
  /** Transaction hash per state reached. */
  txs: Partial<Record<TransferState, string>>;
  sender: string;
  recipient: string;
}

export interface Market {
  price: bigint;
  decimals: number;
  timestamp: number; // oracle seconds
  readAt: number; // ms
  source: string;
}

export interface Quote {
  quotedMinor: bigint;
  issuedAt: number;
  expiresAt: number;
}

export interface Transfer {
  id: string;
  recipient: Recipient;
  usdc: number;
  limitBps: number;
  minimumMinor: bigint;
  marketMinor: bigint;
  quotedMinor: bigint;
  floorMinor: bigint;
  spreadOpenBps: number;
  scenario: Scenario;
  state: TransferState;
  at: Partial<Record<TransferState, number>>;
  payWindowEndsAt: number;
  paidMinor: bigint | null;
  /** Kept with the sender: with the QR it proves the payout request is for the recipient they chose (ADR-010). Never sent to the chain. */
  payoutSalt: string | null;
  /** The payout partner's order id; null until paid. A simulated payout carries SIMULATED_ORDER_PREFIX. */
  payoutOrderId: string | null;
  deliveredMinor: bigint | null;
  basis: DeliveryBasis | null;
  compensationUsdc: number | null;
  mode: Mode;
  chain: ChainInfo | null;
  /** What the transfer is waiting on right now (testnet), e.g. "Opening on Stellar". */
  progress: string | null;
  error: string | null;
}

/**
 * Whether the payment is on the timeout-and-refund path: the demo's failing payout, a refund of an
 * unpaid payment (not of a dispute), or funds held after the pay window ended or a step failed.
 */
export function refundPath(t: Transfer, now: number): boolean {
  return (
    t.scenario === "payout-fails" ||
    (t.at.Refunded !== undefined && t.at.Disputed === undefined) ||
    (t.state === "Funded" && (now >= t.payWindowEndsAt || t.error !== null))
  );
}

export type ChainStep = "attach" | "fund" | "payout" | "finalize";

/** The step this app runs next for a testnet payment, or null when it is waiting on someone else. */
export function nextStep(
  state: TransferState,
  scenario: Scenario,
  payWindowEndsAt: number,
  now: number,
): ChainStep | null {
  switch (state) {
    case "Opened":
      return "attach";
    case "EscrowReady":
      return "fund";
    case "Funded":
      return scenario === "on-time" && now <= payWindowEndsAt ? "payout" : null;
    case "Delivered":
      return "finalize";
    default:
      return null;
  }
}

/** The states a payment went through to reach the state the chain records. */
function statesPassed(r: RemittanceView): TransferState[] {
  const funded: TransferState[] = ["Opened", "EscrowReady", "Funded"];
  switch (r.state) {
    case "Opened":
    case "EscrowReady":
    case "Funded":
      return funded.slice(0, funded.indexOf(r.state) + 1);
    case "Paid":
      return [...funded, "Paid"];
    case "Delivered":
    case "Disputed":
      return [...funded, "Paid", r.state];
    case "Finalized":
      // With no amount from the family, it was settled without them.
      return r.delivered_local_minor > 0n
        ? [...funded, "Paid", "Delivered", "Finalized"]
        : [...funded, "Paid", "Finalized"];
    case "Resolved":
      return [...funded, "Paid", "Disputed", "Resolved"];
    case "Refunded":
      return r.gaian_order_id
        ? [...funded, "Paid", "Disputed", "Refunded"]
        : [...funded, "Refunded"];
  }
}

/** Bring a testnet transfer up to what the chain records. Known times and tx hashes are kept. */
export function syncFromChain(t: Transfer, r: RemittanceView, now: number): Partial<Transfer> {
  const passed = statesPassed(r);
  const ms = (secs: bigint) => Number(secs) * 1000;
  const disputed = passed.includes("Disputed");
  const chainTimes: Partial<Record<TransferState, number>> = { Opened: ms(r.opened_at) };
  if (r.pay_deadline > 0n) chainTimes.Funded = ms(r.pay_deadline) - LIMITS.payWindowSecs * 1000;
  // Once disputed, `challenge_deadline` is the reviewer's deadline, 7 days after the dispute.
  if (r.challenge_deadline > 0n) {
    if (disputed) chainTimes.Disputed = ms(r.challenge_deadline) - 7 * 86_400_000;
    else chainTimes.Paid = ms(r.challenge_deadline) - LIMITS.challengeWindowSecs * 1000;
  }
  if (r.closed_at > 0n) chainTimes[r.state] = ms(r.closed_at);

  // A state the record has no time for takes the next later one.
  const at = { ...t.at };
  let later = now;
  for (const state of [...passed].reverse()) later = at[state] ??= chainTimes[state] ?? later;

  const paid = r.gaian_order_id ? r.paid_local_minor : null;
  const unanswered = r.state === "Finalized" && r.delivered_local_minor === 0n;
  return {
    state: r.state,
    at,
    payWindowEndsAt: r.pay_deadline > 0n ? ms(r.pay_deadline) : t.payWindowEndsAt,
    paidMinor: paid,
    payoutOrderId: r.gaian_order_id ?? null,
    deliveredMinor: unanswered
      ? paid
      : passed.includes("Delivered") || disputed
        ? r.delivered_local_minor
        : null,
    basis:
      r.state === "Finalized"
        ? unanswered
          ? "Optimistic"
          : "Recipient"
        : r.state === "Resolved"
          ? "Arbiter"
          : null,
    chain: t.chain && { ...t.chain, escrow: r.escrow ?? t.chain.escrow },
  };
}

/** The most the Spread Board's bars are scaled to: the limit slider's maximum. */
const BOARD_MAX_BPS = 300;

/** Bar heights from 0 to 1. A spread past the maximum fills its bar and does not flatten the rest. */
export function barHeights(spreadsBps: number[]): number[] {
  const max = Math.min(BOARD_MAX_BPS, Math.max(100, ...spreadsBps.map(Math.abs)));
  return spreadsBps.map((bps) => Math.max(0.04, Math.min(1, Math.abs(bps) / max)));
}

export interface ReceiptView {
  id: string;
  usdc: number;
  marketMinor: bigint;
  quotedMinor: bigint;
  floorMinor: bigint;
  limitBps: number;
  minimumMinor: bigint;
  paidMinor: bigint | null;
  deliveredMinor: bigint | null;
  spreadOpenBps: number;
  spreadPaidBps: number | null;
  /** True when the baht payout was simulated: then the spread is the quoted spread, not a measured one. */
  simulated: boolean;
  /** True when the payout order id is not one this app can vouch for: neither simulated nor from a connected partner. */
  unverified: boolean;
  /** The Stellar tx hash of the USDC leg when a Fystack MPC wallet sent it; the baht leg is still simulated. */
  settledTx: string | null;
  basis: DeliveryBasis | null;
  refunded: boolean;
  compensationUsdc: number | null;
  closedAt: number;
  recipient: Recipient;
  chain: { id: string; recipient: string; txs: Partial<Record<TransferState, string>> } | null;
}

/** A receipt from the receipts contract joined with its payment's terms (GET /api/chain/receipts). */
export interface ChainReceiptWire {
  id: string;
  usdcStroops: string;
  marketMinor: string;
  quotedMinor: string;
  guaranteedMinor: string;
  maxSpreadBps: number;
  paidMinor: string;
  deliveredMinor: string;
  spreadOpenBps: number;
  basis: DeliveryBasis;
  finalizedAt: number;
  recipient: string;
  /** The payment's payout order id (Gaian's, or a simulated one). */
  orderId: string | null;
}

function isSimulated(orderId: string | null): boolean {
  const kind = payoutKind(orderId);
  return kind === "simulated" || kind === "mpc-settled";
}

export function chainReceiptId(id: bigint | string): string {
  return `#${id.toString()}`;
}

/** Map an on-chain receipt to what the receipt and board scenes show. */
export function chainReceiptView(w: ChainReceiptWire): ReceiptView {
  const market = BigInt(w.marketMinor);
  const delivered = BigInt(w.deliveredMinor);
  const guaranteed = BigInt(w.guaranteedMinor);
  return {
    id: chainReceiptId(w.id),
    usdc: Number(BigInt(w.usdcStroops)) / 1e7,
    marketMinor: market,
    quotedMinor: BigInt(w.quotedMinor),
    floorMinor: guaranteed,
    limitBps: w.maxSpreadBps,
    minimumMinor: guaranteed,
    paidMinor: BigInt(w.paidMinor),
    deliveredMinor: delivered,
    spreadOpenBps: w.spreadOpenBps,
    spreadPaidBps: Number(spreadBps(market, delivered)),
    simulated: isSimulated(w.orderId),
    unverified: payoutKind(w.orderId) === "unverified",
    settledTx: fystackTxHash(w.orderId),
    basis: w.basis,
    refunded: false,
    compensationUsdc: null,
    closedAt: w.finalizedAt * 1000,
    recipient: {
      scheme: "PromptPay",
      kind: "mobile",
      last4: "",
      holderName: null,
      country: "TH",
      currency: "THB",
    },
    chain: { id: w.id, recipient: w.recipient, txs: {} },
  };
}

/**
 * All receipts, newest first: the chain's public record plus this session's.
 * When both hold the same payment, the session's copy wins: it carries the
 * transaction hashes and the recipient's PromptPay details.
 */
export function mergeReceipts(chain: ReceiptView[], session: ReceiptView[]): ReceiptView[] {
  const mine = new Set(session.map((r) => r.id));
  return [...session, ...chain.filter((r) => !mine.has(r.id))].sort(
    (a, b) => b.closedAt - a.closedAt,
  );
}

export interface SpreadStats {
  /** Receipts whose spread was measured against a real payout. */
  measured: number;
  /** Receipts closed with a simulated payout: their spread is the quoted spread, so they are left out of the average. */
  simulated: number;
  /** Receipts whose payout order id could not be verified: also left out of the average. */
  unverified: number;
  /** USDC sent in the measured receipts. */
  volume: number;
  /** Volume-weighted average spread of the measured receipts, in bps; null when there are none. */
  averageBps: number | null;
}

/** The receipts the Spread Board lists: those with a paid spread, so no refunds. */
export function settledReceipts(receipts: ReceiptView[]): ReceiptView[] {
  return receipts.filter((r) => r.spreadPaidBps !== null);
}

export function spreadStats(receipts: ReceiptView[]): SpreadStats {
  let measured = 0;
  let simulated = 0;
  let unverified = 0;
  let volume = 0;
  let weighted = 0;
  for (const r of receipts) {
    if (r.spreadPaidBps === null) continue;
    if (r.unverified) {
      unverified += 1;
      continue;
    }
    if (r.simulated) {
      simulated += 1;
      continue;
    }
    measured += 1;
    volume += r.usdc;
    weighted += r.usdc * r.spreadPaidBps;
  }
  return {
    measured,
    simulated,
    unverified,
    volume,
    averageBps: volume > 0 ? Math.round(weighted / volume) : null,
  };
}

export function marketMinorFor(usdc: number, m: Market): bigint {
  return oracleLocalMinor(usdcToStroops(usdc), m.price, m.decimals, CORRIDOR.minorDecimals);
}

/** One local unit (1 THB) priced in USD, and the inverse, as plain numbers for display. */
export function thbPerUsd(m: Market): number {
  return 10 ** m.decimals / Number(m.price);
}

/**
 * Demo offer: the live market amount less a fixed demo spread. It is computed here, not quoted by a
 * payout partner, so it is an estimate; the contract still bounds it against the oracle when it is
 * opened and again when it is paid.
 */
export function previewQuote(usdc: number, m: Market, now: number, ttlSecs: number): Quote {
  const market = marketMinorFor(usdc, m);
  return {
    quotedMinor: (market * (10_000n - DEMO_SPREAD_BPS)) / 10_000n,
    issuedAt: now,
    expiresAt: now + ttlSecs * 1000,
  };
}

export function receiptOf(t: Transfer, closedAt: number): ReceiptView {
  const chain =
    t.chain && t.chain.id !== null
      ? { id: t.chain.id.toString(), recipient: t.chain.recipient, txs: t.chain.txs }
      : null;
  // A refunded dispute has the family's reported amount, but the money came back: nothing was delivered.
  const delivered = t.state === "Refunded" ? null : t.deliveredMinor;
  return {
    id: t.id,
    usdc: t.usdc,
    marketMinor: t.marketMinor,
    quotedMinor: t.quotedMinor,
    floorMinor: t.floorMinor,
    limitBps: t.limitBps,
    minimumMinor: t.minimumMinor,
    paidMinor: t.paidMinor,
    deliveredMinor: delivered,
    spreadOpenBps: t.spreadOpenBps,
    spreadPaidBps: delivered === null ? null : Number(spreadBps(t.marketMinor, delivered)),
    simulated: isSimulated(t.payoutOrderId),
    unverified: payoutKind(t.payoutOrderId) === "unverified",
    settledTx: fystackTxHash(t.payoutOrderId),
    basis: t.basis,
    refunded: t.state === "Refunded",
    compensationUsdc: t.compensationUsdc,
    closedAt,
    // The raw QR is for the payout only: a receipt keeps the last four digits and the name.
    recipient: {
      scheme: t.recipient.scheme,
      kind: t.recipient.kind,
      last4: t.recipient.last4,
      holderName: t.recipient.holderName,
      country: t.recipient.country,
      currency: t.recipient.currency,
    },
    chain,
  };
}

export interface Suggestions {
  limitBps: number;
  minimumMinor: bigint;
  usdc: number;
}

/** Refusal suggestions per the handoff copy rules. */
export function suggestions(
  spread: number,
  quotedMinor: bigint,
  minimumMinor: bigint,
  usdc: number,
  m: Market,
): Suggestions {
  const limitBps = Math.ceil(spread / 5) * 5;
  const lowered = (quotedMinor / 100n) * 100n;
  // Smallest 0.10 USDC step whose quote, at the same spread, meets the minimum.
  const perUsdc = Number(quotedMinor) / usdc;
  let candidate = Math.max(0.1, Math.ceil((Number(minimumMinor) / perUsdc) * 10) / 10);
  while (Number(marketMinorFor(candidate, m)) * (1 - spread / 10_000) < Number(minimumMinor)) {
    candidate = Math.round((candidate + 0.1) * 10) / 10;
  }
  return { limitBps, minimumMinor: lowered, usdc: candidate };
}

export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}
