# ADR-008: The receipts contract is the source of truth; no indexer

Status: Accepted (2026-12-07)

## Context

The Spread Board's claim is that anyone can check the real spread of past payments. If the numbers came from our database or an indexer we run, readers would have to trust us.

## Decision

- When a payment closes, `remittance` writes a receipt to the `receipts` contract (the only allowed writer, set once): amount, market at open, quote, paid, delivered, both spreads, basis, time.
- Per corridor, the contract keeps running stats (count, total USDC, volume-weighted spread sum) and a ring buffer of the **last 50** receipt ids.
- Readers, including the web app's `/api/chain/receipts`, read contract storage directly. Every write extends the storage TTL.

## Consequences

- The board's numbers are the ones the contracts checked; nobody can edit or delete them.
- History beyond the last 50 per corridor is available by id and in the stats, not as a list; a longer browsable history would need events or an indexer, which would then be a convenience, not the source.
- Refunded payments write no receipt (nothing was delivered); they stay visible through the remittance contract's own state.
- _Amended 2026-12-08:_ the board's live feed reads the remittance contract's transition events (`opened` … `refunded`, topics `[name, id]`) straight from Soroban RPC `getEvents`, about a day back, through `/api/chain/events`. It is still not an indexer: nothing is stored beyond a 60-event cache in memory, and RPC's retention window bounds how far back it can see.
