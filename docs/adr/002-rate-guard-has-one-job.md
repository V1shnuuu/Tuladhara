# ADR-002: The rate guard is its own contract with one job

Status: Accepted (2026-12-07)

## Context

The spread check runs twice: when a payment opens (the quote) and when the operator reports the payout (what was actually paid). Putting it inside the remittance contract would mix measurement with escrow and state handling, and make the check harder to audit and reuse.

## Decision

`rate_guard` only measures and enforces:

- `evaluate(local, usdc_amount, candidate)` returns the oracle amount, the spread in basis points, and the reading it used.
- `check(...)` does the same and refuses (`SpreadExceeded`) when the spread is wider than the sender's limit.
- An admin enables corridors and sets their minor-unit decimals. It holds no funds and no payment state.

`remittance` calls `check` in `open` and again in `mark_paid`.

## Consequences

- The rule that protects the sender lives in about 150 lines with its own tests, including the exact boundary (equal to the limit passes, one basis point over fails).
- The web app and scripts call `evaluate` read-only to show the live market amount from the same code path the contract enforces.
- One extra cross-contract call per check; the network budget test shows `fund` and `finalize` stay within limits.
