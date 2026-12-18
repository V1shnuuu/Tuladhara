# ADR-010: Gaian is the payout partner

Status: Proposed (2026-12-12). The client is written and tested; it is not connected to the payout yet, because the Gaian sandbox returned HTTP 500 for every API key on 2026-12-11 and 2026-12-12. Until this ADR is accepted the payout stays simulated ([ADR-006](006-testnet-demo-wallets-and-simulated-payout.md)). The recipient commitment below is already implemented (`apps/web/src/lib/qrCommit.ts`) and enforced on every payout; the Gaian calls are not wired.

## Context

The chain cannot see a PromptPay transfer ([ADR-005](005-recipient-attests-delivery.md)). Today the operator reports the quoted amount as paid, so a receipt's spread is the quoted spread, not a measured one. Gaian pays Thai PromptPay QR codes in baht and settles from Stellar USDC (chain id 148), so it can replace the one step we simulate.

## Decision

- **Gaian pays the baht.** At payout time the operator asks Gaian for a quote (single use, 120 s), places the order, signs the unsigned Stellar transaction Gaian returns with its own key, sends it, calls `verify`, and waits for the order to complete. Only then does it call `mark_paid` with Gaian's real order id and the real baht amount, so the spread on the receipt is measured.
- **Funding.** The operator pays Gaian in USDC from its own balance. The escrowed USDC reaches the operator when the payment finalizes ([ADR-004](004-one-escrow-per-remittance-no-key-can-alter-it.md)). Before signing, the server refuses if Gaian's USDC cost exceeds the escrowed amount by more than a fixed margin.
- **Failure path.** If Gaian rejects the QR, times out or fails, the operator does not call `mark_paid`. The pay window lapses and anyone may call `refund_unpaid`, which returns the USDC to the sender, less the escrow's 0.3% fee. Nothing is half-paid on chain.
- **Sandbox only.** The client refuses any base URL that is not a sandbox host. The project never uses Gaian's production API.
- **Secrets.** `GAIAN_API_KEY` and `GAIAN_API_SECRET` exist only on the server. The browser never sees them.

### The payout must be bound to the recipient the sender chose

The contract stores the recipient as a Stellar address, not a PromptPay account, and the payout endpoint can be called by anyone. If the QR travelled with that request, a third party could race the real request with their own QR and redirect the baht. So:

- At `open`, the sender commits to the QR: `gaian_quote_id = "qr:" + sha256(salt ‖ qr)`, with a random 16-byte salt kept in the transfer's state. The salt stops anyone brute-forcing a 10-digit phone number out of the public ledger.
- The payout request carries `{ qr, salt }`. The server recomputes the hash and compares it with the on-chain value before it contacts Gaian.
- If the browser loses the salt, the payment is not paid and the sender refunds. That costs time, not money.

## Consequences

- **Privacy.** The family's PromptPay QR (a phone number or national id, and a name) is shared with Gaian. When Gaian is connected, the Review screen will say so before the sender approves (not built yet). The ledger holds only the salted hash.
- **Trust.** The operator still reports the payout; Gaian's order id and amount make that report checkable off chain. The family's attestation and the challenge window remain the on-chain check ([ADR-005](005-recipient-attests-delivery.md)). The operator and the arbiter are trusted roles.
- **Cost.** Gaian's fee and rate can be worse than the oracle-bounded quote, so the operator can lose a little per payment. The receipt shows Gaian's real rate and fee, and the ceiling check bounds the loss.
- **Testnet.** It depends on the sandbox accepting Stellar testnet USDC. If it settles on mainnet only, we need Gaian to enable prefund mode for the account, or the payout stays simulated and labelled as such.
- **Double payout.** A per-payment guard in the operator prevents starting two orders for one payment on one server instance. Across serverless instances, the contract state and Gaian's single-use quote make a second payout unlikely but not impossible; this is a testnet limitation.
