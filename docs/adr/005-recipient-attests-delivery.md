# ADR-005: The recipient attests delivery; silence finalizes, shortfalls go to an arbiter

Status: Accepted (2026-12-07)

## Context

The chain cannot see a PromptPay transfer. The operator says it paid; only the family knows what arrived. Releasing on the operator's word alone would make the guarantee meaningless, but waiting forever for a confirmation would lock the operator's money.

## Decision

- After `mark_paid` (re-checked against the oracle and the guarantee), the **recipient's key** calls `attest_delivery` with the amount that arrived.
  - At or above the guaranteed minimum: `Delivered`, then `finalize` releases the escrow to the operator and writes a receipt.
  - Below it: the escrow goes to dispute; a named **arbiter** splits it between sender and operator (`resolve`, amounts must sum to the escrow).
- If the recipient says nothing for the **24 h challenge window**, anyone may call `finalize_unchallenged` (receipt basis: Optimistic).
- If the operator does not report a payout within the **1 h pay window**, anyone may call `refund_unpaid` and the sender gets their USDC back, less the escrow's 0.3% fee.

## Consequences

- The guarantee is enforced by the person it protects, and every receipt says how it was settled: by the family, by silence, or by the reviewer. A refund writes no receipt; it shows in the payment's own state.
- The arbiter is a trusted role; its decisions are on chain and recorded on the receipt, but not automated.
- Time-based steps need someone to call them; `apps/operator` does so, and anyone else can.
- The recipient needs a key. On testnet the app keeps one in the browser (ADR-006); production needs the family's own wallet (ADR-007).
