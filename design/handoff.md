# Handoff

Design deliverables for [PROJECT_NAME] (placeholder: "Landed"). Static HTML and CSS: no framework, no scripts. Each screen file shows every state side by side; build one route per screen and switch states from data.

## Files

| Path | What it is |
|---|---|
| `tokens.json` | W3C design tokens: color (light + `color.dark`), font, typography, space, radius, size, shadow, motion, breakpoint. |
| `tokens.css` | Same tokens as custom properties (`--color-ink`, `--space-4`, `--radius-md`, …). Dark theme: `data-theme="dark"` on `<html>`. Responsive type: `--font-size-h1` etc. alias the `-mobile` value and switch to `-desktop` at 1280 px. |
| `components.css` | All components. Tokens only, no raw colors. Includes `.spec-*` and `.device` classes used only to lay out these design sheets: do not ship those. |
| `components.html` | Catalog of every component, variant and state. |
| `overview.html` | One-page system overview: tokens, type, components, Spread Meter in all states. |
| `screens/S01…S12-*.html` | Screens with all states. |
| `assets/` | `logo-mark.svg`, `logo-mark-mono.svg`, `favicon.svg`, `perforation.svg` (tile), `perforation-edge.svg`, `stamp-family.svg`, `stamp-auto.svg`, `stamp-reviewer.svg`, `stamp-refunded.svg`, `icons/*.svg` (24 px grid, 2 px stroke, `currentColor`). |
| `copy.md` | All microcopy, keyed by screen and state. |

Fonts load from one Google Fonts stylesheet link (Fraunces, Inter, JetBrains Mono, all SIL Open Font License). Self-host in production if you prefer; the family names in `tokens.css` stay the same.

## Data model used by the screens

| Field | Type | Notes |
|---|---|---|
| `senderAmount` | USDC, 2 dp | What the sender pays. |
| `quotedLocal` | local currency | Amount the quote promises. |
| `marketLocal` | local currency | `senderAmount × market rate` at quote time. |
| `spreadOpenBps` | int | `(marketLocal − quotedLocal) / marketLocal × 10,000`, at approval. |
| `spreadPaidBps` | int | Same formula with `deliveredAmount` in place of `quotedLocal`. |
| `guaranteedMinimum` | local currency | Sender's "must receive at least". |
| `maxSpreadBps` | int | Sender's "no worse than" limit. |
| `paidAmount` | local currency | What the payout partner reports paying. |
| `deliveredAmount` | local currency | What the recipient confirmed, or the reviewer found. |
| `state` | enum | `Opened`, `EscrowReady`, `Funded`, `Paid`, `Delivered`, `Disputed`, `Finalized`, `Resolved`, `Refunded`. |
| `deliveryBasis` | enum | `Recipient`, `Optimistic`, `Arbiter`. |
| `timestamps` | per state | Opened, escrow ready, funded, paid, delivered, disputed, finalized, resolved, refunded; plus `payWindowEndsAt`, `autoConfirmAt`, `quoteExpiresAt`, `marketReadAt`. |
| corridor stats | per corridor | `count`, `totalVolume` (USDC), `weightedSpread` (bps, weighted by volume). |

Derived values (compute in the client, never store):

- **Floor** (shown as "Guaranteed at least"): `max(guaranteedMinimum, marketLocal × (1 − maxSpreadBps / 10,000))`, rounded down to the currency's smallest unit.
- **Spread percent**: `spreadOpenBps / 100`, shown with two decimals.
- **Verdict**: `beyond` if `spreadOpenBps > maxSpreadBps` or `quotedLocal < guaranteedMinimum`; `at-limit` if `spreadOpenBps ≥ maxSpreadBps − 10` (within 10 bps) or `quotedLocal < guaranteedMinimum × 1.005`; else `within`. `stale` if `now − marketReadAt > max age (60 s)`.
- **Meter positions** (`--quote`, `--limit`, `--minimum`): `value / scaleMax × 100%`, where each value is a spread in percent below market and `scaleMax` is 2.0%, or the next 0.5% step above `1.25 × max(limit, spread, minimumSpread)` when larger. `minimumSpread = (marketLocal − guaranteedMinimum) / marketLocal`. Omit `__minimum` when no minimum is set or it falls beyond the scale.
- **Refusal suggestions**: see `copy.md`, S05.

Currency formatting: `Intl.NumberFormat` with the currency's own fraction digits (VND 0, PHP 2, MXN 2, USDC 2) and the locale's separators. Symbols: ₫ after the number for VND; ₱ and MX$ before. Dates: `6 Dec 2026, 14:32 UTC`.

## Screens

### S01 Landing · `/`
- **Components**: top bar (desktop) / page header + bottom nav (mobile), Spread Meter (large, illustrative), button primary/secondary, how-steps, stat, skeleton.
- **Data**: corridor stats for the featured corridor (`weightedSpread`, `count`, `totalVolume`); a sample quote for the meter (latest market rate × 500 USDC, house spread).
- **States**: default, stats loading, no receipts yet.
- **Interactions**: "Send money" → `/send`. Board link → `/board`. Meter animates its quote marker once on load (250 ms, ease-out); reduced motion shows it in place.

### S02 Send, step 1: Recipient · `/send`
- **Components**: page header, stepper (1 of 4), scan tile (button), scanner, field with paste button, recipient card, inline alert, button.
- **Data**: parsed QR payload → `{bankName, accountLast4, holderName?, country, currency}`; supported-country list.
- **States**: empty, scanning, parsed, parsed without name, invalid QR, unsupported country.
- **Interactions**: scan tile asks for camera permission and opens the scanner; a successful read moves to parsed. Paste field validates on paste and on blur. "Continue" is disabled until parsed. Back from scanner returns to empty.

### S03 Send, step 2: Amount and guarantee · `/send`
- **Components**: stepper (2 of 4), amount field (`field--amount`), fields with units, Spread Meter (large; compact for transient states), countdown chip, status pill, inline alert, toast, button with loading.
- **Data**: `senderAmount`, `guaranteedMinimum`, `maxSpreadBps` (inputs); quote `{quotedLocal, marketLocal, spreadOpenBps, quoteExpiresAt, marketReadAt}`.
- **States**: loading quote, within, at limit, refreshed, expired, beyond (→ S05), over test limit (field error).
- **Interactions**: debounce input 400 ms, then request a quote. Quote lives 60 s; the chip counts down and turns caution at 10 s. On refresh, the marker animates to its new spot and a toast reports the change in the family's amount. At 0 s show expired and replace "Review" with "Get a fresh quote". `aria-live="polite"` on the meter announces the verdict sentence when it changes. "Review" → step 3 when not beyond.

### S04 Send, step 3: Review and authorize · `/send`
- **Components**: stepper (3 of 4), quote card, Spread Meter (compact, bare), inline alert (info), disclosure ("Under the hood"), countdown chip, passkey placeholder, button with loading.
- **Data**: everything from S03 plus recipient, floor, ETA, `payWindow` (1 h), market reading age and max age, check list, contract identifiers (payment contract, market feed, quote signer, network).
- **States**: review, disclosure open, system passkey sheet, approving.
- **Interactions**: one primary button starts the platform passkey ceremony (WebAuthn). On success, create the request and go to `/track/[id]`. If the quote expires during review, return to S03 expired. If re-checked market data fails a check at submit, go to the matching S05 variant.

### S05 Refused · `/send` (refused state)
- **Components**: status pill, Spread Meter (large, `--beyond` or `--stale`), quote-card rows, card with the sender's inputs, buttons, modal.
- **Data**: quote, `maxSpreadBps`, `guaranteedMinimum`, `senderAmount`, computed shortfall and suggestions, `marketReadAt`.
- **Variants**: spread (`spreadOpenBps > maxSpreadBps`), minimum (`quotedLocal < guaranteedMinimum`), stale market data.
- **Interactions**: "Raise my limit to X%" opens the confirm modal, then returns to S04 with the new limit for this payment only. "Lower my minimum to N" and "Send N USDC instead" update the input and fetch a fresh quote. "Keep … and check again" re-quotes in place. Stale variant retries automatically every 5 s (max 3) and offers "Refresh now". The screen container uses `role="alert"` for spread/minimum and `role="status"` for stale. Inputs are always visible with an Edit link back to S03.

### S06 Tracking · `/track/[id]`
- **Components**: page header, status pill, display amount, timeline (done/current/waiting/problem/upcoming), inline alert, bottom sheet ("Remind your family"), copy field, buttons.
- **Data**: `state`, all `timestamps`, `payWindowEndsAt`, `autoConfirmAt`, `senderAmount`, `quotedLocal`, `paidAmount`, `deliveredAmount`, per-step record links, recipient name and bank.
- **State → step mapping**: Opened → Request approved; EscrowReady → Escrow ready; Funded → Funds secured; Paid → Paid out; Delivered → Family confirmed; Finalized → Done; Disputed → problem item + link to S10; Resolved → Done with reviewer note; Refunded → refund branch + link to S11.
- **States**: in progress (any step current), waiting for family, delayed (pay window has < 15 min left and not Paid), window ended (reclaim enabled), done, refunded, disputed.
- **Interactions**: poll or subscribe for state changes; only mark a step done once its record exists. "Remind them" opens the sheet with the `/r/[id]` link and the native share action. "Reclaim" becomes active at `payWindowEndsAt`. "View record" opens the explorer link in a new tab.

### S07 Recipient · `/r/[id]`
- **Components**: logo, big status icon, quote card, amount field, textarea, timeline, how-steps, inline alert, buttons.
- **Data**: sender first name, recipient first name, bank and last 4, floor, `quotedLocal`, `paidAmount`, paid time, `state`, link validity.
- **States**: first visit (creates passkey), nothing paid yet (state before Paid), returning visit with confirmation (state Paid), success (Delivered), it was less (form), shortfall explained (Disputed), link invalid or expired.
- **Interactions**: first visit creates a passkey bound to this link; fallback is a text-message code. Amount field pre-fills with `paidAmount`. "Yes, it arrived" submits `deliveredAmount` (the typed value) and moves to success. If the typed value is lower than the floor, treat it as "It was less". "Send to a reviewer" opens a dispute. Primary buttons on this route are 56 px tall and body text is 18 px.

### S08 Receipt · `/receipt/[id]`
- **Components**: receipt card with perforated edges, stamp (family / auto / reviewer / refunded), copy field, disclosure, Spread Meter (large, static), buttons, skeleton.
- **Data**: `senderAmount`, `marketLocal`, `quotedLocal`, floor, `paidAmount`, `deliveredAmount`, `spreadOpenBps`, `spreadPaidBps`, `deliveryBasis`, timestamps, record links, receipt id.
- **States**: Recipient, Optimistic, Arbiter, Refunded, loading; desktop observer view.
- **Interactions**: "Copy link" copies `/receipt/[id]` and shows "Link copied" for 2 s. "Print or save as PDF" calls the browser print; print CSS hides nav and buttons and keeps the card at full width. Stamp is chosen by `deliveryBasis` (Refunded overrides).

### S09 Spread Board · `/board`
- **Components**: top bar / bottom nav, stat, corridor list and rows, segmented control, mini chart, data table, inline alert, skeleton, empty state.
- **Data**: corridor stats (`count`, `totalVolume`, `weightedSpread`), last N receipts per corridor (`spreadPaidBps`, `senderAmount`, `deliveryBasis`, finalized time), totals across corridors.
- **States**: default, loading, empty, low sample (corridor `count < 20`).
- **Interactions**: selecting a corridor row updates the chart and the receipt list (desktop: right column; mobile: below). Segmented control picks last 12 / 50 / all. Table rows link to `/receipt/[id]`. Chart has a text alternative listing values; keep the table as the accessible source.
- **Layout**: ≥ 1024 px two columns at 5 / 7 of 12; below that the columns stack.

### S10 Dispute · `/track/[id]` and `/r/[id]` (state Disputed, Resolved)
- **Components**: status pill, card with rows, how-steps, inline alerts, big status icon, buttons.
- **Data**: floor, `paidAmount`, reported `deliveredAmount`, difference, dispute opened time, review deadline (opened + 5 days), reviewer decision `{deliveredAmount, decidedAt}`, compensation in USDC (`gap / market rate at send`).
- **States**: under review (sender), under review (recipient), decided: shortfall confirmed, decided: full amount confirmed.
- **Interactions**: "Add information" / "Add a photo" open a simple upload. Decision moves the receipt to `deliveryBasis = Arbiter`.

### S11 Refund · `/track/[id]` (state Refunded)
- **Components**: big status icon, timeline, card, rows, disclosure, buttons.
- **Data**: `senderAmount`, refund reason (`timeout` or `declined`), `payWindowEndsAt`, refunded time, refund record link.
- **States**: returning, returned (timeout), returned (declined), recipient's view.
- **Interactions**: "Send again" starts `/send` at step 2 with the same recipient and limits, and fetches a new quote.

### S12 System states · any route
- **Components**: big status icon, toast, inline alert, copy field, buttons.
- **States**: offline (full screen and banner), server unavailable, session expired (15 min idle), unsupported browser (no WebAuthn), generic failure with retry and reference code, not allowed, over test limit.
- **Interactions**: offline detection via `navigator.onLine` plus failed requests; pause quote countdowns while offline. Retry buttons repeat the last request. Session expired keeps form state. Unsupported browser checks `PublicKeyCredential` availability before showing any passkey button.

## Transitions and motion

- Screen to screen: 200 ms fade + 8 px slide, ease-out. Reduced motion: instant.
- Spread Meter quote marker: slides from market (left) to position over 250 ms on first render and on each refresh.
- Disclosure chevron rotates 180° over 200 ms.
- Toasts enter from the bottom over 150 ms and stay 4 s (errors stay until dismissed).
- `prefers-reduced-motion: reduce` sets every animation and transition to 0 ms (rule at the end of `components.css`).

## Accessibility checklist

- Text contrast meets WCAG 2.2 AA (ratios listed in `tokens.json`). `caution` is used only for graphics; caution text uses `caution-strong`.
- Focus: 3 px `--color-focus` outline with 2 px offset on every interactive element.
- Touch targets ≥ 44 px (`--size-touch`); default controls 48 px.
- Every input has a visible `<label>`; errors link via `aria-describedby` and set `aria-invalid`.
- Status never depends on color alone: pills carry words; meter markers differ by shape; stamps differ by outline.
- Spread Meter track has `role="img"` with one sentence covering market, quote, limit, minimum and verdict.
- Layouts use flexible units and wrap; check at 200% text size.
