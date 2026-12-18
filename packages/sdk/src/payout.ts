// A payout that did not go through the payout partner is recorded on chain with
// an order id that starts with this prefix, so every reader (the receipts and the
// Spread Board) can tell a simulated payout from a measured one.
export const SIMULATED_ORDER_PREFIX = "preview-";

/** The order id the operator records while the baht payout is simulated. */
export function simulatedOrderId(paymentId: bigint | string, now: number): string {
  return `${SIMULATED_ORDER_PREFIX}${paymentId.toString()}-${now}`;
}

/** An order id that starts with this prefix means a Fystack MPC wallet sent the USDC leg on chain. */
export const FYSTACK_ORDER_PREFIX = "fystack-";

/**
 * Order ids that earlier demo scripts wrote on chain before the shared prefix existed. They are
 * already on the public ledger, so they are still recognised as simulated.
 */
const EARLIER_SIMULATED_PREFIXES = ["e2e-order-", "arb-"];

/**
 * What stands behind a payout record:
 * - "simulated": nothing was sent, so the spread is only the quoted spread.
 * - "mpc-settled": a Fystack MPC wallet sent the USDC on chain, but the baht leg is still simulated.
 * - "unverified": any other id, including a malformed Fystack one. No payout partner is connected,
 *   so nothing can vouch for it.
 * - "measured": a payout partner's own order id. Nothing returns it until a partner is connected
 *   and its ids can be recognised.
 */
export type PayoutKind = "simulated" | "mpc-settled" | "measured" | "unverified";

export function payoutKind(orderId: string | null | undefined): PayoutKind {
  if (!orderId) return "simulated";
  if (orderId.startsWith(FYSTACK_ORDER_PREFIX))
    return fystackTxHash(orderId) ? "mpc-settled" : "unverified";
  if ([SIMULATED_ORDER_PREFIX, ...EARLIER_SIMULATED_PREFIXES].some((p) => orderId.startsWith(p)))
    return "simulated";
  return "unverified";
}

/** The order id recorded when a Fystack wallet settled the USDC leg; `txHash` is the on-chain hash. */
export function fystackOrderId(txHash: string): string {
  return `${FYSTACK_ORDER_PREFIX}${txHash}`;
}

/** The Stellar transaction hash inside a Fystack order id, or null for any other id. */
export function fystackTxHash(orderId: string | null | undefined): string | null {
  if (!orderId?.startsWith(FYSTACK_ORDER_PREFIX)) return null;
  const hash = orderId.slice(FYSTACK_ORDER_PREFIX.length);
  return /^[0-9a-f]{64}$/i.test(hash) ? hash.toLowerCase() : null;
}

/**
 * True when the baht leg was not measured: it covers every kind but "measured" (a missing id
 * counts: nothing was measured). Only "measured" payouts count in the spread average.
 */
export function isSimulatedOrder(orderId: string | null | undefined): boolean {
  return payoutKind(orderId) !== "measured";
}
