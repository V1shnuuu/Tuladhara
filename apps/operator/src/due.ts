import type { RemittanceView } from "@tuladhara/sdk";

export type Due = "finalize" | "finalize_unchallenged" | "refund_unpaid" | "refund_disputed";

/**
 * What the operator should do next for a remittance, if anything, at ledger
 * time `now` (unix seconds). Deadlines are strict, as in the contract: an
 * action is due once `now` is past the deadline.
 */
export function due(
  r: Pick<RemittanceView, "state" | "pay_deadline" | "challenge_deadline">,
  now: number,
): Due | null {
  switch (r.state) {
    case "Delivered":
      return "finalize";
    case "Paid":
      return now > Number(r.challenge_deadline) ? "finalize_unchallenged" : null;
    case "Funded":
      return now > Number(r.pay_deadline) ? "refund_unpaid" : null;
    case "Disputed":
      // After a dispute, challenge_deadline is the arbiter's deadline.
      return now > Number(r.challenge_deadline) ? "refund_disputed" : null;
    default:
      return null;
  }
}
