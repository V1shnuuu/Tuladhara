import type { Recipient } from "./promptpay";
import { oracleLocalMinor, spreadBps, usdcToStroops } from "./rate";
import { CORRIDOR } from "./config";

export type Scene = "home" | "recipient" | "amount" | "refused" | "review" | "track" | "receipt" | "board";

export const FLOW = ["recipient", "amount", "review", "track", "receipt"] as const satisfies readonly Scene[];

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
  deliveredMinor: bigint | null;
  basis: DeliveryBasis | null;
  compensationUsdc: number | null;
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
  basis: DeliveryBasis | null;
  refunded: boolean;
  compensationUsdc: number | null;
  closedAt: number;
  recipient: Recipient;
}

export function marketMinorFor(usdc: number, m: Market): bigint {
  return oracleLocalMinor(usdcToStroops(usdc), m.price, m.decimals, CORRIDOR.minorDecimals);
}

/** One local unit (1 THB) priced in USD, and the inverse, as plain numbers for display. */
export function thbPerUsd(m: Market): number {
  return 10 ** m.decimals / Number(m.price);
}

/**
 * Preview quote: until the payout partner is connected, the offer is the
 * live market amount less a house spread that drifts between refreshes.
 */
export function previewQuote(usdc: number, m: Market, now: number, ttlSecs: number): Quote {
  const houseBps = 45n + BigInt(Math.floor(Math.random() * 31));
  const market = marketMinorFor(usdc, m);
  return { quotedMinor: (market * (10_000n - houseBps)) / 10_000n, issuedAt: now, expiresAt: now + ttlSecs * 1000 };
}

export function receiptOf(t: Transfer, closedAt: number): ReceiptView {
  const delivered = t.deliveredMinor;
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
    basis: t.basis,
    refunded: t.state === "Refunded",
    compensationUsdc: t.compensationUsdc,
    closedAt,
    recipient: t.recipient,
  };
}

export interface Suggestions {
  limitBps: number;
  minimumMinor: bigint;
  usdc: number;
}

/** Refusal suggestions per the handoff copy rules. */
export function suggestions(spread: number, quotedMinor: bigint, minimumMinor: bigint, usdc: number, m: Market): Suggestions {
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
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
}
