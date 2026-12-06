# Microcopy

Rules: second person, plain words, no jargon in primary UI, no exclamation marks in errors, numbers always with units, never blame the user. `{curly}` marks a value filled at runtime. Amounts use the currency's own decimals (VND has none, PHP and MXN have two, USDC has two). Dates read `6 Dec 2026, 14:32 UTC`.

Words to avoid in primary UI: wallet, wallet address, gas, smart contract, transaction hash, token, chain, oracle, escrow (except the "Escrow ready" step title the product requires), seed phrase. These may appear only inside "Under the hood".

## System messages

| Key | System condition | Text |
|---|---|---|
| `err.spread_too_wide` | quote spread > max spread | This offer is {spread}% below the market rate. Your limit is {limit}%. |
| `err.minimum_not_met` | quoted amount < guaranteed minimum | This offer would deliver {shortfall} less than your minimum. |
| `err.market_stale` | market reading older than max age | Market data is a minute old. We will refresh it. |
| `err.quote_expired` | quote TTL reached | This quote expired. Get a fresh one. |
| `err.over_test_limit` | amount > test cap | This test version has a small limit. |
| `err.payout_timeout` | pay window passed without Paid | The payout took too long. You can reclaim your funds. |
| `status.waiting_family` | state Paid, awaiting recipient | Waiting for your family to confirm. |
| `err.not_allowed` | caller not permitted for action | You cannot do that on this payment. |

## S01 Landing (`/`)

| State | Element | Text |
|---|---|---|
| default | Headline | See the rate before you send. Refuse it if it is worse. |
| default | Subhead | You set how far below the market rate you will accept. We stop the payment if the offer is worse, and your family confirms what arrived. |
| default | Meter title | Today, {amount} USDC to {country} |
| default | Primary | Send money |
| default | Secondary (desktop) | See the Spread Board |
| default | Step 1 | **Set your guarantee.** Choose the least your family should get and how far from market you accept. |
| default | Step 2 | **We check every offer.** If it is worse than your limit, the payment does not go ahead. |
| default | Step 3 | **Family confirms.** They tap once to say it arrived. A public receipt records the real spread. |
| default | Stat labels | average spread, {country} · public receipts · USDC sent |
| default | Board link | See every receipt on the Spread Board |
| no receipts | Card | **No public receipts yet.** The first confirmed payment will set the average spread here. |

## S02 Recipient (`/send`, step 1)

| State | Element | Text |
|---|---|---|
| empty | Title | Who are you sending to? |
| empty | Body | Ask your family for the payment QR from their banking app. Scan it, or paste the code. |
| empty | Scan tile | Scan their QR · Uses your camera. Nothing is saved. |
| empty | Paste label | Or paste the code |
| empty | Helper | Countries available now: {country list}. |
| empty | Primary (disabled) | Continue |
| scanning | Title | Scan their QR |
| scanning | Hint | Hold steady inside the square |
| scanning | Status | Looking for a payment QR… |
| scanning | Secondary | Paste the code instead |
| parsed | Title | Is this the right person? |
| parsed | Card | {name} · {bank} · account ending {last4} · {country} · receives {currency name} ({symbol}) |
| parsed | Info | The name comes from their bank. Check it before you continue. |
| parsed | Quiet | Scan a different QR |
| parsed, no name | Card | {bank} account · Ending {last4} · {country} · Their bank did not share a name. |
| invalid QR | Error | This is not a payment QR. Ask your family for the one in their banking app under "Receive". |
| invalid QR | Secondary | Scan again |
| unsupported | Title | We cannot send to this country yet |
| unsupported | Body | You can send to {country list} today. Nothing has been charged. |
| unsupported | Quiet | Tell me when {country} opens |
| unsupported | Primary | Scan a different QR |

## S03 Amount and guarantee (`/send`, step 2)

| State | Element | Text |
|---|---|---|
| all | Labels | You send · My family must receive at least · No worse than this under the market rate |
| all | Limit helper | {limit}% is {bps} basis points. Your family gets at least {floor} at today's market. |
| all | Meter legend | Market · Your quote · Your minimum |
| all | Footer line | Your family receives **{quoted}** |
| all | Primary | Review |
| within | Pill | Within your limit |
| at limit | Pill | Close to your limit |
| at limit | Alert | **Close to your limit.** This offer is {spread}% below the market rate. Your limit is {limit}%. If the market moves before you approve, we may refuse it. |
| loading | Status / button | Getting a quote… / Getting a quote |
| refreshed | Toast | Quote refreshed. Your family now receives {quoted} ({delta}). |
| expired | Chip | Expired |
| expired | Summary | This quote expired. Get a fresh one. |
| expired | Primary | Get a fresh quote |
| beyond | Pill | Refused |
| beyond | Primary | See your options |
| over test limit | Field error | This test version has a small limit: {cap} USDC per payment. |

## S04 Review and authorize (`/send`, step 3)

| State | Element | Text |
|---|---|---|
| review | Hero label | {name} receives |
| review | Guarantee | Guaranteed at least {floor} |
| review | Rows | You send · Market would give · Difference from market · Time to arrive |
| review | Time value | Usually under 15 min |
| review | Safety alert | **If it fails, you can reclaim your funds.** Your {amount} USDC is held, not spent, until your family is paid. If the payout does not happen within 1 hour, you can take it back. |
| review | Disclosure | Under the hood |
| review | Primary | Approve with fingerprint or face |
| disclosure | Section heads | Market reading · Checks that will run when you approve · Identifiers |
| disclosure | Market rows | Rate · Age ({age} s, accepted up to {max} s) · Read at |
| disclosure | Checks | Offer is no more than {bps} bps under market · Family receives at least {minimum} · Market reading is under {max} s old · Amount is within the test limit of {cap} USDC · Funds stay held until payout or reclaim |
| disclosure | Identifier rows | Payment contract · Market feed · Quote signer · Network |
| passkey | Placeholder | Approve sending {amount} USDC. Use your fingerprint or face. [Product name] never sees it. |
| approving | Alert | **Securing your funds.** This takes a few seconds. Keep this page open. |
| approving | Button | Approving |

## S05 Refused (`/send`, step 2 refused)

| Variant | Element | Text |
|---|---|---|
| all | Pill | Refused for you |
| all | Inputs card | Your choices · Send **{amount} USDC** · at least **{minimum}** · no worse than **{limit}%** · Edit |
| spread | Title | This offer is worse than your limit |
| spread | Body | This offer is {spread}% below the market rate. Your limit is {limit}%. Nothing was sent. |
| spread | Rows | Measured spread · Your limit · Family would get · Short of your limit by |
| spread | Primary | Raise my limit to {suggested}% |
| spread | Secondary | Keep {limit}% and check again |
| spread | Footnote | Offers change every minute. We will not send unless an offer is within your limit. |
| spread | Modal | **Raise your limit to {suggested}%?** Your family would receive {quoted}, which is {gap} below the market amount. This applies to this payment only. · Raise to {suggested}% and review · Keep {limit}% |
| minimum | Title | This offer is below your minimum |
| minimum | Body | This offer would deliver {shortfall} less than your minimum. Nothing was sent. |
| minimum | Rows | Family would get · Your minimum · Short by · Spread ({spread}%, within your {limit}%) |
| minimum | Primary | Lower my minimum to {suggested minimum} |
| minimum | Secondary | Send {suggested amount} USDC instead |
| minimum | Footnote | {suggested amount} USDC delivers about {amount} at this offer. |
| stale | Pill | Paused for a moment |
| stale | Title | Market data is a minute old |
| stale | Body | We will refresh it. We only compare offers against a fresh market rate, so we paused instead of guessing. |
| stale | Rows | Last market reading ({age} s ago) · We accept up to ({max} s) · Next try (in {n} s) |
| stale | Primary | Refresh now |
| stale | Footnote | Your money has not moved. |

Suggestion rules: raise the limit to the smallest 0.05% step above the measured spread; lower the minimum to the quoted amount rounded down to 1,000 ₫ (or to 1.00 in two-decimal currencies); increase the send amount to the smallest 0.10 USDC step that meets the minimum.

## S06 Tracking (`/track/[id]`)

| Step / state | Title | Explanation |
|---|---|---|
| Opened | Request approved | You approved {amount} USDC with a {limit}% limit. |
| EscrowReady | Escrow ready | A safe holding place for this payment is set up. |
| Funded (current) | Securing funds | Moving your {amount} USDC into holding. Usually under a minute. |
| Funded (done) | Funds secured | Your {amount} USDC is held until your family is paid. |
| Paid (current) | Paying out | The payout partner is sending {quoted} to {bank}. Pay window ends {time}. |
| Paid (done) | Paid out | {paid} sent to {bank}. |
| Delivered | Family confirmed | They said {delivered} arrived. |
| Finalized | Done | (link: View record) |
| any done step | Link | View record |
| waiting | Pill / alert | Waiting for family / **Waiting for your family to confirm.** If they do not answer within 72 hours, it confirms automatically on {date}. |
| waiting | Action | Remind them |
| waiting | Sheet | **Remind your family.** Send them the link again. It opens a page where they confirm what arrived. · Copy · Share link |
| delayed | Pill / alert | Delayed / **The payout is taking longer than usual.** The pay window ends at {time} ({n} min). If it is not paid by then, you can reclaim your {amount} USDC. |
| delayed | Step | Paying out · {n} min so far · Not paid yet. Your money is still held safely. |
| delayed | Button (disabled) | Reclaim my funds (from {time}) |
| window ended | Alert | **The payout took too long.** You can reclaim your funds. {amount} USDC returns to you. |
| window ended | Primary | Reclaim {amount} USDC |
| done | Hero | {delivered} arrived. Your family confirmed at {time}. |
| done | Primary | View receipt |
| refunded | Pill / hero | Refunded / {amount} USDC returned to you on {date} |
| refunded | Step | Not paid out · The pay window ended before payout. |
| disputed | Pill / hero | Under review / Your family reported that less arrived. |
| disputed | Step | Family reported {amount} · An independent reviewer will decide within 5 days. |

## S07 Recipient (`/r/[id]`)

| State | Element | Text |
|---|---|---|
| first visit | Title | {sender} is sending you money |
| first visit | Body | At least **{floor}** will arrive in your {bank} account. When it does, tell us how much came, so {sender} knows. |
| first visit | Card | **First, keep this page safe.** Your phone will ask for your fingerprint or face. That is all. No password, nothing to write down. |
| first visit | Primary | Continue with fingerprint or face |
| first visit | Fallback | Phone without fingerprint or face? Use a code by text message |
| nothing paid | Title | The money is on its way |
| nothing paid | Body | You should receive at least **{floor}**. It usually arrives within 15 minutes. |
| nothing paid | Note | We will send you a message when it has been paid. You can close this page. |
| nothing paid | Steps | {sender} sent it · Paying to your bank · You confirm |
| returning | Greeting | Welcome back, {first name} |
| confirm | Title | Did the money arrive? |
| confirm | Card | You should receive at least **{floor}** · Paid to {bank} ··· {last4} at {time}. {sender}'s offer was {quoted}. |
| confirm | Field | How much arrived in your account? · Check your bank app. Type the amount you see. |
| confirm | Primary | Yes, it arrived |
| confirm | Secondary | It was less |
| success | Title | Thank you, {first name} |
| success | Body | We told {sender} that **{delivered}** arrived. You do not need to do anything else. |
| success | Secondary | See the receipt |
| it was less | Body | Tell us what arrived. Someone who does not work for either side will check it. |
| it was less | Alert | **That is {gap} less than promised.** At least {floor} was promised. Your bank may also show a fee; include only what reached your account. |
| it was less | Field | Amount that arrived · Anything else? (optional) |
| it was less | Primary | Send to a reviewer |
| shortfall explained | Title | We are checking it |
| shortfall explained | Body | You said **{delivered}** arrived. A reviewer will compare it with the bank's payout record. |
| shortfall explained | Steps | **Within 5 days.** The reviewer decides. We tell you and {sender}. · **If you are right.** The missing amount is recorded and the payout partner must make it up. |
| link invalid | Title | This link no longer works |
| link invalid | Body | It may be old or copied wrong. Ask the person who sent you money to share it again. If you already confirmed, nothing else is needed. |

## S08 Receipt (`/receipt/[id]`)

| State | Element | Text |
|---|---|---|
| all | Kicker | USDC → {currency name} |
| all | Rows | Sent · Market amount at the time · Quoted · Guaranteed at least · Paid out · Family confirmed · Spread at open · Spread paid |
| all | Foot | Opened {date time} · Confirmed {time} · {receipt id} |
| all | Actions | Copy link · Print or save as PDF |
| copied | Toast | Link copied |
| Recipient | Stamp | Confirmed by family |
| Optimistic | Stamp | Auto-confirmed |
| Optimistic | Row value | No answer in 72 h |
| Optimistic | Foot | Auto-confirmed means no one reported a problem within 72 hours of payout. |
| Arbiter | Stamp | Resolved by reviewer |
| Arbiter | Hero sub | delivered, as found by review |
| Arbiter | Foot | The reviewer found {delivered} arrived. The {gap} gap is recorded against the payout partner. |
| Refunded | Stamp | Refunded |
| desktop | Side title | What this receipt shows |
| desktop | Side body | The sender asked for no worse than {limit}% under market. The offer was {spread}% under. {outcome sentence} |
| disclosure | Rows | Market reading · Request approved · Funds secured · Paid out · Family confirmed · Payment contract · Delivery basis |

## S09 Spread Board (`/board`)

| State | Element | Text |
|---|---|---|
| default | Title | Spread Board |
| default | Intro | Every confirmed payment, with the spread that was actually paid. Updated as receipts close. |
| default | Stat labels | receipts · USDC sent · weighted avg spread |
| default | Corridor meta | {count} receipts · {volume} USDC |
| default | Corridor note | Average spread is weighted by amount sent. Spread paid uses what the family confirmed, not what was quoted. |
| default | Chart caption | {country} · spread paid on the last {n} receipts |
| default | Table heads | Date (UTC) · Corridor · Sent · Spread paid · Confirmed by |
| default | Confirmed-by values | Family · Auto · Reviewer |
| default | Link | See all receipts |
| low sample | Alert | **Only {n} receipts so far.** Averages from fewer than 20 receipts can swing a lot. Read them as early signs, not a trend. |
| low sample | Corridor spread caption | low sample |
| empty | Empty state | **No receipts yet.** When the first payment is confirmed, its receipt and the real spread appear here. · How it works |
| loading | Screen reader | Loading the Spread Board |

## S10 Dispute

| State | Element | Text |
|---|---|---|
| sender, review | Title | Your family reported a different amount |
| sender, review | Rows | Promised at least · Payout partner says it paid · Your family says it received · Difference |
| sender, review | Next steps | **An independent reviewer checks.** They compare the bank's payout record with what your family reported. They do not work for you, your family or the payout partner. · **A decision within 5 days.** By {date}. Most take 1 to 2 days. · **The receipt records the result.** The spread paid on the public receipt uses the amount the reviewer finds. |
| sender, review | Note | You do not need to do anything. We will message you when there is a decision. |
| sender, review | Secondary | Add information |
| recipient, review | Title | We are checking what arrived |
| recipient, review | Body | You said **{delivered}** arrived. At least **{floor}** was promised. A reviewer will look at the bank's record. You will hear back by {date}. You do not need to do anything. |
| recipient, review | Info | A photo of your bank screen can help. It is optional. · Add a photo |
| decided, shortfall | Title | The reviewer found {delivered} arrived |
| decided, shortfall | Body | The bank's record matches what your family reported. The payout was {gap} below your guaranteed minimum. |
| decided, shortfall | Alert | **You get back {usdc} USDC.** That is the value of the {gap} shortfall at the market rate when you sent. |
| decided, full | Title | The reviewer found the full amount arrived |
| decided, full | Body | The bank's record shows {paid} reached the account on {date time}. A bank fee may explain a lower balance. |

## S11 Refund

| State | Element | Text |
|---|---|---|
| returning | Title | Your {amount} USDC is coming back |
| returning | Body | The payout took too long, so you reclaimed your funds. This usually takes under a minute. |
| returning | Steps | Reclaim requested · Returning funds · Back with you |
| returned | Title | {amount} USDC is back with you |
| returned, timeout | Why | The payout partner did not pay your family within the 1-hour pay window, which ended at {time}. Nothing reached your family's account. |
| returned, declined | Why | The payout partner could not pay this bank account. Ask your family to check their payment QR, then try again. |
| returned | Rows | Returned · Fees kept · Returned at |
| returned | Primary / note | Send again / We will get a fresh quote. Your limits stay the same. |
| recipient | Title / body | This payment was cancelled / It could not be paid to your account in time, so the money went back to {sender}. You do not need to do anything. |

## S12 System states

| State | Title | Body | Action |
|---|---|---|---|
| offline | You are offline | Check your connection. Nothing you started has been lost, and no money moves while you are offline. | Try again |
| offline banner | — | You are offline. Quotes are paused. | — |
| server unavailable | We cannot reach our service | This is on our side. Payments already in progress are safe and continue on their own. Try again in a few minutes. | Try again · Check a payment on the Board |
| session expired | Please sign in again | For your safety we sign you out after 15 minutes without activity. Your amounts and limits are saved. | Sign in with fingerprint or face |
| unsupported browser | This browser cannot use fingerprint or face sign-in | Open this page in an up-to-date browser on your phone, such as the one that came with it. Your link will still work. | Copy link |
| generic failure | Something went wrong | Your money has not moved. Try again, and if it keeps happening, wait a few minutes. Reference {code}. | Try again |
| not allowed | You cannot do that on this payment | Only the sender can reclaim funds, and only after the pay window ends. | — |
| over test limit | This test version has a small limit | You can send up to {cap} USDC per payment. | Send {cap} USDC |

## Accessibility strings

| Element | Pattern |
|---|---|
| Spread Meter | Market {market}. Your quote {quoted}, {spread}% below market. Your limit is {limit}%. Your minimum is {minimum}. {Verdict: Within your limit / Close to your limit, still allowed / Refused: the quote is beyond your limit / Refused: the quote is {shortfall} below your minimum}. |
| Spread Meter, stale | Market data is {age} seconds old. No verdict until it refreshes. |
| Countdown | Quote valid for {m:ss} |
| Stamp | Confirmed by family on {date} / Auto-confirmed after 72 hours with no report / Resolved by reviewer |
| Stepper | Step {n} of 4 |
| Back button | Back |
