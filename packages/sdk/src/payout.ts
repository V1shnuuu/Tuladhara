// A payout that did not go through the payout partner is recorded on chain with
// an order id that starts with this prefix, so every reader (the receipts and the
// Spread Board) can tell a simulated payout from a measured one.
export const SIMULATED_ORDER_PREFIX = "preview-";

/** The order id the operator records while the baht payout is simulated. */
export function simulatedOrderId(paymentId: bigint | string, now: number): string {
  return `${SIMULATED_ORDER_PREFIX}${paymentId.toString()}-${now}`;
}

/** True when no payout partner order backs this payment (a missing id counts: nothing was measured). */
export function isSimulatedOrder(orderId: string | null | undefined): boolean {
  return !orderId || orderId.startsWith(SIMULATED_ORDER_PREFIX);
}
