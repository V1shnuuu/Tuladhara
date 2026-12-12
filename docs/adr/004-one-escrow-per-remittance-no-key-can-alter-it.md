# ADR-004: One Trustless Work escrow per remittance; no key can alter it

Status: Accepted (2026-12-07, after spike U4)

## Context

The sender's USDC must be held, not spent, until the family is paid, and must come back if the payout never happens. Trustless Work's single-release escrow already implements holding, milestone approval, release and disputes, and is pinned here as a wasm (`contracts/vendor`, sha256 `d7b5b8d4…`). Its roles (approver, release signer, admin, platform, dispute resolver, receiver) are powerful: whoever holds admin or platform can change the escrow.

## Decision

- `remittance.attach_escrow` deploys **one escrow per remittance** from the pinned wasm hash, with a salt derived from the remittance id, and initializes it with a fixed role layout:
  - approver and release signer: the remittance contract itself;
  - service provider and receiver: the operator (who fronted the baht);
  - **admin and platform: the receipts contract**, which has no code path that calls an escrow;
  - dispute resolver: the `escrow_agent` contract (the escrow forbids the resolver from also being approver or release signer), which obeys only the remittance contract.
- The escrow is funded with exactly the remittance amount; the platform fee is zero.

## Consequences

- No person's key can modify or drain an escrow after it is deployed: every release, refund or split goes through the remittance contract's state machine.
- Each payment's funds are isolated; a bug or dispute in one cannot touch another.
- Deploying a contract per payment costs more than a shared vault (one extra transaction, `attach_escrow`), accepted for the isolation.
- Trustless Work charges its protocol fee on release and resolution (paid to the configured fee address).
