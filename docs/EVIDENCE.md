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

## Full Orbit additions (2026-12-25)

Added for Stellar Hacks: Full Orbit, on the `full-orbit` branch. The live site runs `main` and does not have these features. Every transaction below was looked up on its own network on 2026-12-25 and succeeded there.

### USDC from Ethereum to Stellar (Circle CCTP V2)

Two transfers, one by script and one through the web app. Each time, 1 test USDC left Ethereum Sepolia and 0.9999 arrived on Stellar testnet, after Circle's fee. In the web app transfer, a real browser used the real page and server, and a scripted test wallet stood in for a wallet extension. It shows the page works; it is not a test of MetaMask itself.

| What it shows                                        | Transaction                                                                                                                | Confirmed (UTC)  |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| Script: 1 USDC is burned on Sepolia                  | [`0x96c6bfcc…`](https://sepolia.etherscan.io/tx/0x96c6bfcca212da1506ee4c0c217054e67eb1836ec771e173d748ef7eccbbd547)        | 2026-12-25 07:50 |
| Script: the USDC is minted and forwarded on Stellar  | [`02ecfb36…`](https://stellar.expert/explorer/testnet/tx/02ecfb368984a971803e2c843fecd437cea9f9629a4dd372f09b5951dd30aec5) | 2026-12-25 07:51 |
| Web app: approval of 1 USDC                          | [`0xf564a252…`](https://sepolia.etherscan.io/tx/0xf564a252e4bdc1491ae18ce0f6fb7362528ec8342fd98214e05dc65632b4c762)        | 2026-12-25 19:58 |
| Web app: 1 USDC is burned on Sepolia                 | [`0xf5558532…`](https://sepolia.etherscan.io/tx/0xf5558532dc15429ec8dee2266d015a8f362d487ffb632d08e1e4f04b56bae3eb)        | 2026-12-25 19:58 |
| Web app: the USDC is minted and forwarded on Stellar | [`7cfc5f41…`](https://stellar.expert/explorer/testnet/tx/7cfc5f41be9580dd6e0e395459bbb89fbdbf21b12b9e09946074b8f71c14336a) | 2026-12-25 19:58 |

### Paid quote over MPP

Each is a payment of 0.001 test USDC for one quote. The same payment sent a second time was refused.

| What it shows                                       | Transaction                                                                                                                | Confirmed (UTC)  |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| Paid quote                                          | [`9ff72d99…`](https://stellar.expert/explorer/testnet/tx/9ff72d99a8276ec3908760ea0776c5f4e3bb06ccdb34f4666f21bd01cd6219a7) | 2026-12-25 08:28 |
| Paid quote                                          | [`1d0798ea…`](https://stellar.expert/explorer/testnet/tx/1d0798ea6a83ff58bcf8d333ae2f39e74c9b2bbae98fabd75dc944a0f3cc9d79) | 2026-12-25 08:29 |
| Paid quote                                          | [`e371ef7e…`](https://stellar.expert/explorer/testnet/tx/e371ef7ed6b3344818d27ce92260de2fb6e931f28e36a625df7f67f97941754d) | 2026-12-25 08:34 |
| Paid quote, from a fresh clone with no operator key | [`d7b211ca…`](https://stellar.expert/explorer/testnet/tx/d7b211caa4ef3aa610d90941c291821389789580d8ad79e644641d564153d106) | 2026-12-25 11:26 |

### Receipts copied to Ethereum (Axelar)

For each receipt, all 12 fields read back from Sepolia matched Stellar. Asking for a receipt that does not exist (999) was refused by the contract.

| Receipt                         | Sent from Stellar                                                                                                          | Carried by Axelar                                                                                                | Stored on Sepolia                                                                                                   | Stored (UTC)     |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ---------------- |
| 11, by script                   | [`bcf5047c…`](https://stellar.expert/explorer/testnet/tx/bcf5047cb4345a40d213fe37bb9a9ca8979d6b2676c3f2a37321afced42635bc) | [Axelarscan](https://testnet.axelarscan.io/gmp/bcf5047cb4345a40d213fe37bb9a9ca8979d6b2676c3f2a37321afced42635bc) | [`0x32f335e8…`](https://sepolia.etherscan.io/tx/0x32f335e8d06e8af216c197dac415e01837186fc41b5a8b024973a227a591b069) | 2026-12-25 09:19 |
| 2, by script                    | [`1bc27cb0…`](https://stellar.expert/explorer/testnet/tx/1bc27cb024b1d78b2293c568e82e063f42ba9379870c623aa0984e33bf1e6f55) | [Axelarscan](https://testnet.axelarscan.io/gmp/1bc27cb024b1d78b2293c568e82e063f42ba9379870c623aa0984e33bf1e6f55) | [`0x4a4e758a…`](https://sepolia.etherscan.io/tx/0x4a4e758a91079b70e6cc6544789dd35d411deba58d3b1ff86c5cfd528e9d16bb) | 2026-12-25 09:21 |
| 10, from the button on its page | [`001531ab…`](https://stellar.expert/explorer/testnet/tx/001531ab87d2f7cfd7ca860eee59360d778ad575633adade925e78b942be4c7c) | [Axelarscan](https://testnet.axelarscan.io/gmp/001531ab87d2f7cfd7ca860eee59360d778ad575633adade925e78b942be4c7c) | [`0x190849f8…`](https://sepolia.etherscan.io/tx/0x190849f8a15ecfcf482dc4455892f89ab4c4d3d09b44a66b632aed1a4b03a11b) | 2026-12-25 10:04 |

Check one yourself, with no key: `pnpm install && pnpm build`, then `pnpm --filter @tuladhara/scripts exec tsx receipt-to-ethereum.ts --check 11`.

These receipts record **simulated** baht payouts, and the copies on Ethereum are marked simulated too. The copies are only as trustworthy as Axelar.

### New contracts

| Contract       | Network          | Address                                                                                                                                                                                                                                            |
| -------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| receipt_sender | Stellar testnet  | [`CDCKPLCMWJG4LGXDMYLIXUN6B54JZRYDIDXH4VTFLN46JIPEYXIPHLJA`](https://stellar.expert/explorer/testnet/contract/CDCKPLCMWJG4LGXDMYLIXUN6B54JZRYDIDXH4VTFLN46JIPEYXIPHLJA)                                                                            |
| ReceiptProof   | Ethereum Sepolia | [`0x6aDfd5A4913F2877Fe258BE2f04C06fcfB9Ece2D`](https://sepolia.etherscan.io/address/0x6aDfd5A4913F2877Fe258BE2f04C06fcfB9Ece2D) ([deployment](https://sepolia.etherscan.io/tx/0x68d9856c3f8f046b9ed3188596c5502e7e9bec9c7ed282a7d85d158e329cb2ef)) |

The payment contracts were not redeployed. The new contracts have not been audited. `refund_disputed` still has not been run on chain.
