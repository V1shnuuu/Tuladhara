# ADR-006: Testnet demo with browser test wallets, a server-side operator, and a simulated baht payout

Status: Accepted for testnet only (2026-12-08)

## Context

Judges and testers should be able to run a real transfer on the deployed contracts in about a minute, without installing a wallet, obtaining test USDC, or holding the operator's key. The payout partner (Gaian) is not connected yet, so no real baht can move.

## Decision

- **Sender and family wallets** are Stellar keypairs kept in the browser's localStorage, created on first use, funded by friendbot. The sender buys test USDC for XLM on the testnet DEX.
  - _Amended 2026-12-08:_ the sender may instead connect **Freighter** (on Testnet) and approve `open`, `fund` and any refund there, plus a USDC trustline and a test USDC purchase the first time. The family keeps the in-browser wallet, because its confirmation happens in this app. A transfer remembers its sender's address, so a later refund asks the same wallet.
- **The operator** signs on the web server with `OPERATOR_SECRET_KEY`: `attach_escrow`, `mark_paid`, `finalize`. Its endpoint is guarded (same origin, per-client and global rate limits, fresh payments only, a fee floor).
- **The payout** is reported as the quoted amount. The contract still re-checks it against the oracle, the guarantee and the pay window; only the bank transfer is simulated, and the app says so.
- **Instant preview** stays available: the same journey in the browser with compressed timings, for the 1 h and 24 h windows and for servers without the operator key.

## Consequences

- Every on-chain step is real and links to its transaction; the Spread Board reads the receipts contract.
- Browser keypairs are fine for testnet and unacceptable for real money: anyone with access to the browser profile holds the keys. Production uses ADR-007.
- The operator pays all fees. The fee floor pauses testnet mode before the account runs dry.
- Anyone can open a payment and have the operator "pay" it on testnet; they only move their own test USDC to the operator. Acceptable here, removed once the payout partner reports real payouts.
