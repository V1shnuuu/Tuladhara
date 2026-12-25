# Security

Tuladhara is a **testnet demonstration**. Its contracts hold test USDC only and have not been audited. Do not deploy them to mainnet or send them real funds.

## Reporting a vulnerability

Report it privately through [GitHub's private vulnerability reporting](https://github.com/V1shnuuu/Tuladhara/security/advisories/new), not in a public issue. Include the contract or route, the steps to reproduce, and, where you can, a testnet transaction hash.

You will get a reply within 7 days. Fixes are made on `main` and redeployed to testnet. There is no bug bounty.

## What is in scope

- The Soroban contracts in `contracts/` (`remittance`, `rate_guard`, `receipts`, `escrow_agent`, `passkey_wallet`, `receipt_sender`, `landed_types`), and `ReceiptProof.sol` in `packages/receipt-proof`, which holds receipt copies on Ethereum Sepolia.
- The web app's server routes in `apps/web/src/app/api/`, above all `/api/chain/operator`, `/api/chain/sponsor`, `/api/chain/passkey`, `/api/chain/cctp` and `/api/chain/prove`, which sign with the operator key.
- The SDK in `packages/sdk` and the operator watcher in `apps/operator`.

Out of scope: the vendored Trustless Work escrow wasm (report to Trustless Work), the Reflector oracle (report to Reflector), Stellar testnet itself, and the browser test wallets described below.

## Who is trusted with what

The contracts have no upgrade function. Each privileged address can do only the following:

| Role                           | Can                                                                                                                                                                                                                                                                | Cannot                                                                                                                                                            |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Operator** (fronts the baht) | Attach an escrow to an open transfer, and mark it paid with a payout amount. The payout is re-checked against the oracle and the sender's limits.                                                                                                                  | Release escrowed USDC to itself: release needs the recipient's confirmation or an unchallenged window. Change an escrow's terms or move another transfer's funds. |
| **Arbiter**                    | Split a _disputed_ transfer's escrow between sender and operator. The two amounts must add up to the escrowed amount exactly. If it does not decide within 7 days, anyone can call `refund_disputed` to return the USDC to the sender, less the escrow's 0.3% fee. | Act on a transfer that is not disputed, or send funds to anyone but the sender and operator.                                                                      |
| **Rate guard admin**           | Enable or disable a currency corridor.                                                                                                                                                                                                                             | Change a transfer's quote, or the oracle age limit set at deployment.                                                                                             |
| **Receipts admin**             | Set which contract may write receipts, once.                                                                                                                                                                                                                       | Edit or delete a receipt.                                                                                                                                         |
| **Reflector oracle**           | Provide the FX reading every offer is checked against. A wrong reading would pass a bad quote.                                                                                                                                                                     | Sign or move funds.                                                                                                                                               |

Each transfer's escrow is a separate contract. Its admin and platform roles are held by the receipts contract, which has no code that calls an escrow. Its dispute resolver is `escrow_agent`, which obeys only the remittance contract. So no person's key can alter or drain an escrow ([ADR-004](docs/adr/004-one-escrow-per-remittance-no-key-can-alter-it.md)).

What the chain does not check is listed under [Trust in the README](README.md#trust).

## Testnet shortcuts (by design, not vulnerabilities)

These keep the demo usable without a wallet install or a banking partner ([ADR-006](docs/adr/006-testnet-demo-wallets-and-simulated-payout.md)):

- **Browser test wallets.** The sender's and recipient's testnet secret keys are generated in the browser and kept in `localStorage`. Anyone with access to that browser profile can use them. They hold only friendbot XLM and test USDC.
- **Simulated payout.** No baht is sent. The operator marks the payout as made, and the recipient's in-app confirmation stands in for the bank's. Such receipts carry an order id starting `preview-`, are labelled simulated in the app, and are left out of the Spread Board average.
- **The payout is bound to the recipient the sender chose.** When a payment is opened the sender records a salted hash of the recipient's PromptPay QR on chain (`qr:` + sha256 of salt and QR; [ADR-010](docs/adr/010-gaian-is-the-payout-partner.md)). A payout request must carry the QR and salt that hash to it, so a third party who calls the payout endpoint with their own QR is refused with `403`. The salt stays in the sender's browser; if it is lost the payment is simply not paid and the sender refunds.
- **Fystack MPC wallet (optional, local only).** When `FYSTACK_*` is set, a self-hosted [Fystack stellar-wallet](https://github.com/fystack/stellar-wallet) (unaudited, testnet only, 2-of-3 MPC) sends the payment's USDC to a stand-in partner address and the operator records `fystack-<tx hash>` as the order id ([ADR-011](docs/adr/011-fystack-mpc-signs-the-usdc-leg.md)). The client accepts only a `localhost` URL, never sends more than the escrowed amount or above the contract's ceiling, records each payout in a local journal file before sending so it is never sent twice, even after a restart, and checks the transaction's memo, asset, amount and destination on Horizon testnet before marking anything paid. Its login (email and password) is a secret in `.env.local`. The baht leg is still simulated.
- **Operator key on the server.** The web server holds `OPERATOR_SECRET_KEY`, a testnet key, so that visitors can run real transfers.

## Abuse limits on the operator's routes

`/api/chain/operator`, `/api/chain/sponsor`, `/api/chain/passkey`, `/api/chain/cctp` and `/api/chain/prove` spend the operator's testnet XLM, so together they:

- accepts only same-origin requests. This is a convenience, not authentication: the `Origin` header is set by the caller, so a script can send any value. Browsers cannot be driven by other sites, which is all it protects against;
- allows 45 calls a minute per client and 300 an hour in total, answering `429` with `Retry-After` past either limit. The counters live in each server instance's memory, so on serverless hosting every instance counts separately and a restart resets them. They bound the damage per instance, not globally. The operator's account sequence is also shared by all instances, so two simultaneous steps on different instances can collide. Only creating the family's sponsored account is retried automatically; any other step fails with an error. Once the payment is open on chain, the sender can press Try again;
- acts on a payment's steps only for transfers opened in the last 15 minutes and in the state the step expects;
- co-signs only two exact transaction shapes ([ADR-009](docs/adr/009-the-family-needs-no-xlm.md)): the creation of a new account with a sponsored reserve and a zero balance, and a fee bump around one `attest_delivery` call, signed by the recipient it names, for a payment awaiting confirmation, bidding at most 1 XLM. Each sponsored account locks 1 XLM of the operator's reserve;
- for passkey wallets ([ADR-007](docs/adr/007-passkey-smart-wallets-with-fee-sponsorship.md)), deploy only `passkey_wallet` contracts from the pinned wasm, top up only those wallets, only up to the testnet amount limit and at most 2,000 test USDC in any hour per server instance, and submit only `open`, `fund` or `refund_unpaid` calls the sender's wallet authorized, or an `attest_delivery` the payment's own recipient wallet authorized while the payment awaits confirmation. The operator is the source and fee payer, never an authorizer, and bids at most 2 XLM;
- for USDC from Ethereum (Circle CCTP), accept only the hash of a Sepolia transaction. The message, its attestation, the amount and the recipient are read from Circle's sandbox, never from the caller. A message is minted only if it burns Sepolia USDC to Stellar through Circle's forwarder, is for at most 200 USDC, has not been minted, and names a recipient that can receive it (an account with the USDC trustline, or an existing contract). The operator signs only `mint_and_forward` on that forwarder, authorizes nothing, and bids at most 1 XLM; it never spends its own USDC here. A mint costs it about 0.004 XLM. Any valid burn is delivered, including one not made on this site, so someone sending many tiny burns can have the operator pay their fees, within the limits above. Each status check also counts towards those limits;
- for a proof on Ethereum (Axelar), accept only a receipt's number. The record is read from the chain by `receipt_sender`, never from the caller. Nothing is sent for a receipt that Sepolia already holds or that does not exist; otherwise one send per receipt per server instance, repeated only after 10 minutes or once, sooner, if Axelar reports that it failed. The operator signs only `send` on the deployed `receipt_sender` with itself as payer, and checks that the authorization holds nothing but the gas payment: at most 0.5 XLM for Axelar (about 0.09 in practice), at most 5 XLM in any hour per server instance, and a transaction bid of at most 1 XLM. Watching a proof reads Sepolia and Axelarscan from the browser and costs the operator nothing. An abuser can ask for every unproven receipt to be proven, spending up to that hourly gas allowance per instance plus transaction fees; a new receipt costs them a whole testnet payment first;
- pauses testnet mode for everyone once the operator's balance falls below `OPERATOR_MIN_XLM` (default 100 XLM).

These limit spending; they do not authenticate visitors. An abuser can use up test XLM and pause testnet mode, which leaves the instant preview working. They can also use up the operator's test USDC through passkey top-ups, now limited to 2,000 USDC an hour per server instance, which would stop passkey payments while the test wallet and the preview keep working. That limit is per instance, not global: every instance counts its own, and a restart resets it.

## Secrets

- Keys stay in the Stellar CLI keystore or a git-ignored `.env.local`. `.env.example` lists the variable names only.
- CI runs [gitleaks](https://github.com/gitleaks/gitleaks) over the full git history on every push and pull request. Its rules include one for Stellar secret seeds ([`.gitleaks.toml`](.gitleaks.toml)).
- If a key is ever committed, treat it as leaked: rotate it (create a new testnet account and redeploy), then remove it from history.
