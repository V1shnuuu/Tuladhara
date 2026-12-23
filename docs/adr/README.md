# Architecture decision records

Short records of the decisions that shape Tuladhara: what was decided, why, and what it costs. Code comments cite them by number.

| #                                                           | Decision                                                                            | Status                  |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------- |
| [001](001-reflector-fiat-oracle-and-thb.md)                 | Measure offers against the Reflector fiat oracle; start with the THB corridor       | Accepted                |
| [002](002-rate-guard-has-one-job.md)                        | The rate guard is its own contract with one job: measure and enforce                | Accepted                |
| [003](003-integer-math-rounded-against-the-provider.md)     | Integer math, rounded against the provider, shared golden vectors                   | Accepted                |
| [004](004-one-escrow-per-remittance-no-key-can-alter-it.md) | One Trustless Work escrow per remittance; no key can alter it                       | Accepted                |
| [005](005-recipient-attests-delivery.md)                    | The recipient attests delivery; silence finalizes, shortfalls go to an arbiter      | Accepted                |
| [006](006-testnet-demo-wallets-and-simulated-payout.md)     | Testnet demo: browser test wallets, server-side operator, simulated baht payout     | Accepted (testnet only) |
| [007](007-passkey-smart-wallets-with-fee-sponsorship.md)    | Passkey smart wallets with server-side fee sponsorship                              | Accepted (testnet)      |
| [008](008-receipts-contract-is-the-source-of-truth.md)      | The receipts contract is the source of truth; no indexer                            | Accepted                |
| [009](009-the-family-needs-no-xlm.md)                       | The family needs no XLM: sponsored reserves and fee bumps                           | Accepted (testnet)      |
| [010](010-gaian-is-the-payout-partner.md)                   | Gaian is the payout partner; the payout is bound to the QR the sender committed to  | Proposed                |
| [011](011-fystack-mpc-signs-the-usdc-leg.md)                | A Fystack MPC testnet wallet signs the payout's USDC leg (baht leg stays simulated) | Proposed                |

Recorded 2026-12-08 (010: 2026-12-12). Earlier decisions were taken during the spikes (docs/spikes) and the contract build, and are written down here after the fact.
