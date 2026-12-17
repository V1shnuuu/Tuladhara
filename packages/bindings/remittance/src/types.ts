import {Address} from '@stellar/stellar-sdk';

    /**
 * Event: Paid
 */
export interface PaidEvent {
  name: "Paid";
  data: {
    id: bigint;
    at: bigint;
  };
}

/**
 * Error Enum: Error
 */
export const Error = {
  301 : { message: "BadState" },
  302 : { message: "NotSender" },
  303 : { message: "NotRecipient" },
  304 : { message: "NotOperator" },
  305 : { message: "NotArbiter" },
  306 : { message: "QuoteExpired" },
  307 : { message: "AmountOverCap" },
  308 : { message: "AmountInvalid" },
  309 : { message: "OrderAlreadyUsed" },
  310 : { message: "PayWindowClosed" },
  311 : { message: "PayWindowOpen" },
  312 : { message: "ChallengeWindowOpen" },
  313 : { message: "BelowGuarantee" },
  314 : { message: "ResolutionMismatch" },
  315 : { message: "NotFound" },
  316 : { message: "Overflow" },
  317 : { message: "DisputeWindowOpen" }
}

/**
 * Deployment configuration. Escrow `admin` and `platform` roles are given to
 * the receipts contract, which has no code path that calls an escrow, so no
 * key can alter an escrow after it is deployed (ADR-004).
 */
export interface Config {
  arbiter: string;
  challenge_window_secs: bigint;
  escrow_agent: string;
  escrow_wasm_hash: Uint8Array;
  max_usdc_amount: bigint;
  operator: string;
  pay_window_secs: bigint;
  rate_guard: string;
  receipts: string;
  trustless_work_fee_to: string;
  usdc: string;
}

/**
 * Event: Funded
 */
export interface FundedEvent {
  name: "Funded";
  data: {
    id: bigint;
    at: bigint;
  };
}

/**
 * Event: Opened
 */
export interface OpenedEvent {
  name: "Opened";
  data: {
    id: bigint;
    at: bigint;
  };
}

/**
 * Event: Disputed
 */
export interface DisputedEvent {
  name: "Disputed";
  data: {
    id: bigint;
    at: bigint;
  };
}

/**
 * Event: Refunded
 */
export interface RefundedEvent {
  name: "Refunded";
  data: {
    id: bigint;
    at: bigint;
  };
}

/**
 * Event: Resolved
 */
export interface ResolvedEvent {
  name: "Resolved";
  data: {
    id: bigint;
    at: bigint;
  };
}

/**
 * Event: Delivered
 */
export interface DeliveredEvent {
  name: "Delivered";
  data: {
    id: bigint;
    at: bigint;
  };
}

/**
 * Event: Finalized
 */
export interface FinalizedEvent {
  name: "Finalized";
  data: {
    id: bigint;
    at: bigint;
  };
}

/**
 * Struct: Remittance
 */
export interface Remittance {
  challenge_deadline: bigint;
  closed_at: bigint;
  delivered_local_minor: bigint;
  escrow: string | null;
  gaian_order_id: string | null;
  gaian_quote_id: string;
  guaranteed_min_local_minor: bigint;
  id: bigint;
  local: string;
  max_spread_bps: bigint;
  opened_at: bigint;
  oracle_local_open: bigint;
  paid_local_minor: bigint;
  pay_deadline: bigint;
  quoted_local_minor: bigint;
  recipient: string;
  sender: string;
  spread_open_bps: bigint;
  spread_paid_bps: bigint;
  state: State;
  usdc_amount: bigint;
}

/**
 * Event: EscrowReady
 */
export interface EscrowReadyEvent {
  name: "EscrowReady";
  data: {
    id: bigint;
    at: bigint;
  };
}

/**
 * On-chain remittance state machine (spec section 3.3).
 */
 export type State =
  { tag: "Opened"; values: void } |
  { tag: "EscrowReady"; values: void } |
  { tag: "Funded"; values: void } |
  { tag: "Paid"; values: void } |
  { tag: "Delivered"; values: void } |
  { tag: "Disputed"; values: void } |
  { tag: "Finalized"; values: void } |
  { tag: "Resolved"; values: void } |
  { tag: "Refunded"; values: void };
    export type ContractEvent = PaidEvent | FundedEvent | OpenedEvent | DisputedEvent | RefundedEvent | ResolvedEvent | DeliveredEvent | FinalizedEvent | EscrowReadyEvent;
    