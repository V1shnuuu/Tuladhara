# ADR-001: Measure offers against the Reflector fiat oracle; start with THB

Status: Accepted (2026-12-06, after spike U3)

## Context

The product promise is "see the rate before you send, refuse it if it is worse". That needs a market rate the contract itself can read, not one the app or the payout partner supplies. The first target corridor was USDC to Vietnamese dong.

Spike U3 read every Reflector oracle on testnet and mainnet. The testnet fiat oracle (`CCSSOHT…NV4W`, base USD, 14 decimals, 300 s resolution) serves EUR, GBP, CHF, CAD, MXN, ARS, BRL, THB and XAU. No Reflector oracle serves VND. Prices run USD per one local unit, and timestamps are in seconds.

## Decision

- Read the market rate on chain from the Reflector fiat oracle, through the SEP-40 `lastprice` interface.
- Launch with **THB** (Thailand, PromptPay payouts), which both Reflector and the payout partner's markets cover. BRL and ARS are the other overlaps.
- Refuse readings older than **600 s** (two oracle periods), configurable per deployment.

## Consequences

- The rate check is independent of the payout partner: it cannot quote and also grade itself.
- A stale or missing oracle stops payments (`OracleStale`, `OracleMissing`) instead of guessing. The app explains the pause and retries.
- Reflector's sources are aggregated off chain; that trust is stated in the README's trust table.
- Adding a corridor is `rate_guard.set_corridor`, but only for currencies the oracle serves.
