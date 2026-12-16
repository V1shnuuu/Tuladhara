# ADR-011: A Fystack MPC testnet wallet signs the payout's USDC leg

Status: Proposed (2026-12-13). The client and the operator wiring are written and tested, and were run once against a local Fystack stack on 2026-12-13: a 2-of-3 MPC wallet sent 1 USDC to a partner wallet, and Horizon shows the transaction as successful ([tx f9bb9a8e…0c8d](https://stellar.expert/explorer/testnet/tx/f9bb9a8e8bcfaa3997a099a0ec37bad17760596e340e2ce4c0bd4ce0da390c8d)). That run used the settlement code directly. On 2026-12-16 a full app transfer ran with Fystack on: the MPC wallet sent 100 USDC ([tx e039a254…eb99](https://stellar.expert/explorer/testnet/tx/e039a254413f3c52f4797a37fd33afb9ecbecdcf75f8861bdcc55989273deb99)) and the receipts contract records it as receipt 46 with that hash in the order id. Whether a self-hosted Fystack testnet wallet counts for the hackathon challenge has been put to the organisers.

## Context

The baht payout is simulated ([ADR-006](006-testnet-demo-wallets-and-simulated-payout.md)), and Gaian, the intended partner ([ADR-010](010-gaian-is-the-payout-partner.md)), has had its sandbox failing with HTTP 500 for every key since 2026-12-11. Fystack's hosted API lists Stellar mainnet only, which this project never uses. Fystack's open-source [stellar-wallet](https://github.com/fystack/stellar-wallet) is testnet only and signs with a 2-of-3 mpcium cluster, so the private key is never assembled. It runs with Docker, not on Vercel.

## Decision

- **What Fystack does.** When a payout runs and `FYSTACK_*` is configured, a Fystack MPC treasury wallet sends the payment's USDC to a payout-partner address (a stand-in for an off-ramp deposit address). The operator waits for the transaction to confirm, checks it on Horizon testnet, and only then calls `mark_paid` with the order id `fystack-<tx hash>`.
- **What it does not do.** It does not pay baht. The baht leg stays simulated, and every receipt says so. `payoutKind` in the SDK has three kinds: `simulated`, `mpc-settled` (a `fystack-` id) and `measured` (a partner's own order id). Only `measured` receipts count in the Spread Board average. Nothing in the app or the README says Gaian is connected.
- **Local only.** The client accepts only a `localhost` base URL, so it can never reach a hosted or mainnet service. The live Vercel site stays simulated; the README and the demo video carry the evidence of the Fystack run.
- **Safety.** One send per payment id per server run; never more than the escrowed USDC or the contract's ceiling; a payment held for approval counts as a failure; on any failure nothing is marked paid, the pay window lapses and the sender can use `refund_unpaid`. After USDC may have left, a retry is blocked so it cannot pay twice.
- **Secrets.** The Fystack login is in `.env.local` only; the wallet uses session cookies, not API keys.

## Consequences

- **Honest value.** The USDC leg of a payment is really signed by an MPC wallet and visible on the testnet ledger. The family's baht is still not paid by anyone.
- **Fragile.** The wallet is third party, unaudited and cookie-based, so its API can change; the tests mock it and the code reads only the fields it needs.
- **Double-pay risk.** The guard is in memory. If the server restarts after USDC left but before `mark_paid`, the same payment could be sent again. The memo `tuladhara <payment id>` makes that visible, and this is a testnet demo.
- **Gaian.** Still the intended baht partner. If its sandbox recovers, the payout can call it first and keep this leg as a separate, labelled step.
