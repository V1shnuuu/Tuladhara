# ADR-003: Integer math, rounded against the provider, with shared golden vectors

Status: Accepted (2026-12-07)

## Context

The spread is the number the whole product is about, and three places compute it: the contracts, the web app (to warn before a refusal) and the operator. Floating point would let them disagree by a satang at a boundary, which shows up as a payment the app called fine being refused on chain.

## Decision

- All amounts are integers: USDC in 7-decimal stroops, local currency in minor units, the oracle price with its own decimals. `i128` in Rust, `bigint` in TypeScript.
- `oracle_local_minor = ceil(usdc * 10^(D + m) / (price * 10^7))`: rounded **up**, so the market amount the offer is measured against is never understated.
- `spread_bps = ceil((oracle - candidate) * 10_000 / oracle)`: rounded **up**, so a borderline offer counts as slightly worse, not slightly better.
- Every operation is checked; overflow is an error, never a wrap.
- `scripts/golden.py` generates vectors (Python's arbitrary-precision integers). The Rust tests and the web app's tests both read `contracts/landed_types/src/golden.rs`.

## Consequences

- The web mirror (`apps/web/src/lib/rate.ts`) matches the contract exactly; it was checked against a live `rate_guard.evaluate` on testnet.
- Rounding always favours the sender, by at most one minor unit and one basis point.
- Changing the formula means regenerating the vectors, which forces both sides to change together.
