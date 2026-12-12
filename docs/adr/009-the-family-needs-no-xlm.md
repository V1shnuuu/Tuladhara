# ADR-009: The family needs no XLM: sponsored reserves and fee bumps

Status: Accepted (2026-12-08, testnet)

## Context

The recipient's family signs one transaction, `attest_delivery`, to confirm what arrived. On Stellar that needs an account, which needs a reserve (2 × 0.5 XLM), and a fee. Asking a family in Thailand to buy XLM before they can say "it arrived" defeats the product. On testnet friendbot hid the problem; on mainnet it would not.

## Decision

- **Account creation is sponsored** (CAP-33). The browser builds one transaction from the operator: `begin_sponsoring_future_reserves`, `create_account` with a **zero** starting balance, `end_sponsoring_future_reserves`. The family signs it, and `/api/chain/sponsor` checks its exact shape (`checkSponsoredAccount` in the SDK) before the operator signs and submits.
- **The confirmation's fee is bumped** (CAP-15). The family simulates and signs `attest_delivery` without sending it (`signAttestDelivery`). The server accepts only a single call to the remittance contract's `attest_delivery`, signed by the recipient that call names, for a payment in `Paid` whose recipient is that account, bidding at most 1 XLM. It then wraps it in a fee bump paid by the operator.
- Both share the operator route's rate limits and its low-balance pause.
- If sponsoring the account fails, the app falls back to friendbot, so the demo keeps working.

## Consequences

- The family's account holds 0 XLM, from creation through confirmation. The testnet browser test asserts this on Horizon after a real transfer.
- The operator locks 1 XLM of reserve per family account it sponsors, and pays about 0.02 XLM per confirmation. On mainnet that is the cost of onboarding a recipient, and it belongs in the fee.
- The operator can revoke the sponsorship later; it does not, so the account stays usable for the next transfer to the same family.
- The sender still pays their own fees. Sponsoring them too is part of ADR-007.
