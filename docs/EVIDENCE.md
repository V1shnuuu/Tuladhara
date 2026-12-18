# Evidence: what is real, what is simulated, and how to check

Everything here runs on Stellar **testnet** with test USDC. No baht has been paid to anyone.

Every transaction linked below was looked up on Horizon testnet on 2026-12-19 and is marked successful there.

## What is real and what is not

| Part                                               | Status                       | What that means                                                                                                                                                                     |
| -------------------------------------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Market rate                                        | Real, testnet                | Read from Reflector's testnet price oracle.                                                                                                                                         |
| Rate limit and minimum                             | Real, testnet                | The contract checks them when a payment opens and again when it is marked paid. A worse offer is refused.                                                                           |
| Escrow, confirmation, release, refund and receipts | Real, testnet                | Soroban transactions. Each step in the app links to its own.                                                                                                                        |
| The offer (the quoted baht amount)                 | Estimate                     | The market amount less a fixed 0.60%. No payout partner quoted it.                                                                                                                  |
| The baht payout                                    | **Simulated**                | The operator reports the quoted amount as paid. These receipts are labelled, and left out of the average spread.                                                                    |
| Fystack MPC wallet                                 | Real on testnet, run locally | A self-hosted 2-of-3 wallet sent the USDC leg of one app payment (below). The live site does not use it, because the wallet runs only on our machine.                               |
| Gaian                                              | **Not connected**            | A sandbox client is written and tested against mocks. The sandbox answered HTTP 500 on Dec 11 and 12, so it was never wired in ([ADR-010](adr/010-gaian-is-the-payout-partner.md)). |
| Instant preview                                    | Simulated, in the browser    | A timed walkthrough with a live market rate. It sends nothing to the network.                                                                                                       |

A refund returns the sender's USDC less the 0.3% fee that the Trustless Work escrow keeps.

## Check it in 90 seconds

1. Open the [live site](https://tuladhara.vercel.app/). The market rate shows how old the oracle reading is.
2. Choose **Send money**, use the sample PromptPay code, and continue.
3. Drag the spread limit down to 0.10%. The offer is refused. Raise the limit to carry on.
4. On Review, keep **Stellar testnet** and approve. Each step on the next screen links to its transaction. The network takes about a minute, or longer the first time.
5. Confirm as the family and open the receipt. It names the receipts contract and says that the payout was simulated.

If the network is slow, choose **Instant preview** under "Under the hood" on the Review screen.

## Proof transactions

### Current contracts (deployed 2026-12-17)

From the scripted run logged in full in [DEMO.md](DEMO.md).

| What it shows                                                            | Transaction                                                                                                                | Confirmed (UTC)  |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| Payment 1 opens: 2 USDC, the offer is inside the limit                   | [`ac22d76a…`](https://stellar.expert/explorer/testnet/tx/ac22d76afbbc09f09e18f33f3b21c9bde5b6ce31d2a2dffebc38a8c816ce7875) | 2026-12-17 03:47 |
| Payment 1 closes: the family confirmed, escrow released, receipt written | [`2d067904…`](https://stellar.expert/explorer/testnet/tx/2d067904679632f308c53386ea55ec3fabbb17db93ba9d746a53c27cee3b7e57) | 2026-12-17 03:47 |
| Payment 2: the family reported less, and the arbiter split the escrow    | [`dadaf64d…`](https://stellar.expert/explorer/testnet/tx/dadaf64db2bcb1073196b3ab073cbc94cbac5fc373aed05c4bbf8cb8e783214d) | 2026-12-17 03:48 |

### Previous contracts (2026-12-07 to 2026-12-17)

These payments are still on chain, but the live Spread Board does not list them.

| What it shows                                                          | Transaction                                                                                                                | Confirmed (UTC)  |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| The first transfer opens                                               | [`c9c93578…`](https://stellar.expert/explorer/testnet/tx/c9c93578bd5ed3af98cb90c9dada0319c032d6bec7f9d016e1dd1a7123c17188) | 2026-12-08 12:24 |
| The first transfer closes, with its receipt                            | [`cd6bea81…`](https://stellar.expert/explorer/testnet/tx/cd6bea8114b2a7b4775560b9d26e6f5fe7fce4fa1c16e758f1be3a106b3a4c84) | 2026-12-08 12:24 |
| Fystack MPC wallet sends 100 USDC for payment 46 (memo `tuladhara 46`) | [`e039a254…`](https://stellar.expert/explorer/testnet/tx/e039a254413f3c52f4797a37fd33afb9ecbecdcf75f8861bdcc55989273deb99) | 2026-12-16 12:17 |

### Outside the payment contracts

| What it shows                                                                   | Transaction                                                                                                                | Confirmed (UTC)  |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| A paid call to the x402 quote API                                               | [`03868a8e…`](https://stellar.expert/explorer/testnet/tx/03868a8e9aa6164c1898c00804edef26709de377fe0395b3e8bb579827dafec5) | 2026-12-12 08:11 |
| Fystack settlement test of 1 USDC, not tied to a payment (memo `tuladhara 999`) | [`f9bb9a8e…`](https://stellar.expert/explorer/testnet/tx/f9bb9a8e8bcfaa3997a099a0ec37bad17760596e340e2ce4c0bd4ce0da390c8d) | 2026-12-13 11:28 |

The Fystack transfers go to a second wallet of ours that stands in for a payout partner. They show MPC signing on testnet, not a payout to a family.

## Deployments

| Contract     | Current                                                                                                                                                                 | Previous                                                                                                                                                                |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| remittance   | [`CAA6WIW7KEJHVJMBH664KIOQ3HBXQTJLTGIMXIFQD2CRB2B3PS7E63T7`](https://stellar.expert/explorer/testnet/contract/CAA6WIW7KEJHVJMBH664KIOQ3HBXQTJLTGIMXIFQD2CRB2B3PS7E63T7) | [`CCKZYKGKLOWRGT7AEGPFJESS6I5XN3EZXXLVSS3VFIL77Y23IKE4HTUL`](https://stellar.expert/explorer/testnet/contract/CCKZYKGKLOWRGT7AEGPFJESS6I5XN3EZXXLVSS3VFIL77Y23IKE4HTUL) |
| rate_guard   | [`CDRZQXH4JDIDR4UCILCHB3XCKKXI4AMJ3BPUCX6U4TFIVFDQHUX2CLBY`](https://stellar.expert/explorer/testnet/contract/CDRZQXH4JDIDR4UCILCHB3XCKKXI4AMJ3BPUCX6U4TFIVFDQHUX2CLBY) | [`CBXFR7JYNVBRZC3ULUAI6U7Z62CIVT676KZ5NDMMQCRZCT6LCHJQTEHU`](https://stellar.expert/explorer/testnet/contract/CBXFR7JYNVBRZC3ULUAI6U7Z62CIVT676KZ5NDMMQCRZCT6LCHJQTEHU) |
| receipts     | [`CC3KW6EQAYABRERGKESUE2VLWJAFA7LXDU7DVIJXDTU3VQEHKCOZZMTR`](https://stellar.expert/explorer/testnet/contract/CC3KW6EQAYABRERGKESUE2VLWJAFA7LXDU7DVIJXDTU3VQEHKCOZZMTR) | [`CCEIVRN3VCL2A3BIFH7MMTJWPSYH2LINHJO4Q3ATIU63KT4Z5L3PTZUB`](https://stellar.expert/explorer/testnet/contract/CCEIVRN3VCL2A3BIFH7MMTJWPSYH2LINHJO4Q3ATIU63KT4Z5L3PTZUB) |
| escrow_agent | [`CBZOXYWFMHCWZZ6X6QAWM47NWEADXMQM7T3JXU55LRYJGNYYTY7O2G2Z`](https://stellar.expert/explorer/testnet/contract/CBZOXYWFMHCWZZ6X6QAWM47NWEADXMQM7T3JXU55LRYJGNYYTY7O2G2Z) | [`CBETMFGA4GOJKBR4DIVODH42CPN7DD3HXXH3NELCLQMUX6KJVGZHBXBR`](https://stellar.expert/explorer/testnet/contract/CBETMFGA4GOJKBR4DIVODH42CPN7DD3HXXH3NELCLQMUX6KJVGZHBXBR) |

The contracts were redeployed to add a deadline for disputes the arbiter leaves open. Payment numbers started again at 1, so a number alone does not identify a payment: say which deployment it belongs to.

## Not proven on chain

- `refund_disputed`, the refund after the arbiter is silent for 7 days. The contract tests cover it. The contracts have not been live long enough to run it.
- A measured spread. That needs a payout partner that really pays baht.
- The contracts have not been audited.
