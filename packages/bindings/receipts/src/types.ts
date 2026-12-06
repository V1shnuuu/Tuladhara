

    /**
 * Error Enum: Error
 */
export const Error = {
  201 : { message: "NotAdmin" },
  202 : { message: "WriterAlreadySet" },
  203 : { message: "WriterNotSet" },
  204 : { message: "DuplicateReceipt" },
  205 : { message: "NotFound" },
  206 : { message: "Overflow" }
}

/**
 * Event: Recorded
 */
export interface RecordedEvent {
  name: "Recorded";
  data: {
    id: bigint;
    local: string;
  };
}

/**
 * Struct: Receipt
 */
export interface Receipt {
  basis: DeliveryBasis;
  delivered_local_minor: bigint;
  finalized_at: bigint;
  id: bigint;
  local: string;
  oracle_local_open: bigint;
  paid_local_minor: bigint;
  quoted_local_minor: bigint;
  spread_open_bps: bigint;
  spread_paid_bps: bigint;
  usdc_amount: bigint;
}

/**
 * Struct: CorridorStats
 */
export interface CorridorStats {
  count: bigint;
  spread_weighted_sum: bigint;
  total_usdc: bigint;
}

/**
 * Union: DeliveryBasis
 */
 export type DeliveryBasis =
  { tag: "Recipient"; values: void } |
  { tag: "Optimistic"; values: void } |
  { tag: "Arbiter"; values: void };
    export type ContractEvent = RecordedEvent;
    