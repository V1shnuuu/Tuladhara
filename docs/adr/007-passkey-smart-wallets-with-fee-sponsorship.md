# ADR-007: Passkey smart wallets with server-side fee sponsorship

Status: Proposed (evidence from spike U5; not built yet)

## Context
Senders and families should not manage seed phrases or hold XLM for fees. Spike U5 showed a passkey smart wallet (`smart-account-kit` 0.11, on the audited OpenZeppelin `stellar-accounts` contracts) authorizing a nested USDC transfer of the same shape as `remittance.fund`, verified on testnet with real P-256 WebAuthn signatures.

## Decision (proposed)
- Each sender and recipient gets a passkey smart wallet. The device's passkey signs only Soroban **auth entries**.
- A server-side **sponsor** is the transaction source and pays fees; it submits `{func, auth}` payloads and deploys wallets. The sponsor key never reaches the browser.
- The SDK derives `contextRuleIds` from the simulated auth tree: one id per invocation, root and nested (U5 failed with `ContextRuleIdsLengthMismatch` until it did).
- The WebAuthn `rpId` and origin are the deployed web origin.

## Consequences
- Replaces the browser keypairs of ADR-006 for anything beyond testnet.
- The sponsor endpoint needs the same abuse limits as the operator endpoint, plus per-wallet quotas.
- Until this is built, Freighter (a browser extension) is the interim option for people who want to sign with their own wallet. It is available on testnet as the "Your wallet" choice ([ADR-006](006-testnet-demo-wallets-and-simulated-payout.md)).
