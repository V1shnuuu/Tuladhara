# Full Orbit video script (2 minutes)

Covers only what is new on the `full-orbit` branch. The first video covers the rest of the app.

## Script

About 230 words, so there is room to speak slowly.

| Time | Show                                                                                                                   | Say                                                                                                                                                                                                                                                                         |
| ---- | ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0:00 | Home page with the live rate                                                                                           | "Tuladhara sends USDC home to Thailand on Stellar, and refuses any rate worse than the limit you set. For Full Orbit, I connected it to the world outside Stellar, in three ways."                                                                                          |
| 0:15 | "Bring USDC from Ethereum": type 1, approve and confirm in MetaMask. Cut the wait. Show the Sepolia and Stellar links. | "First, getting money in. Your USDC may be on Ethereum. You approve it in your Ethereum wallet, Circle moves it across, and it lands in your Stellar wallet. Here is the transaction on each side."                                                                         |
| 0:45 | Terminal: run `mpp-client.ts`. Point to the 200 answer and the settlement link.                                        | "Second, selling the rate. A program or an AI agent can buy one fair quote for a tenth of a cent. There is no sign-up and no API key. It pays in USDC on Stellar, and gets the live oracle rate back."                                                                      |
| 1:10 | Spread Board, open a receipt, click "Prove it on Ethereum". Cut the wait. Scroll the table of matching fields.         | "Third, proof that travels. Every payment leaves a receipt on Stellar. One click sends a copy to Ethereum through Axelar. The contract reads the receipt itself, so nobody can type in better numbers. Then the page reads it back from Ethereum and compares every field." |
| 1:40 | The Axelarscan page, then the line saying the payout was simulated                                                     | "This is testnet, and the baht payout is still simulated. The copy on Ethereum says that too."                                                                                                                                                                              |
| 1:50 | README, "How to run"                                                                                                   | "You can check a receipt yourself with one command, and no keys. See the rate before you send, and prove it afterwards."                                                                                                                                                    |

## Before recording

- Run the `full-orbit` branch on `localhost:3000`. The live site does not have these features. Set `OPERATOR_SECRET_KEY` and `MPP_SECRET_KEY` in `apps/web/.env.local`.
- Use a browser with MetaMask on Sepolia, holding a little test ETH and at least 1 test USDC.
- Pick a receipt that is not on Ethereum yet. Receipts 2, 10 and 11 already are, so they show no button.
- Record at 1080p. Put "wait shortened" on screen at both cuts; each wait is about one minute.
- Keep `.env.local`, private keys and passwords off screen.

## Do not say

- That baht was paid, or that a payout partner is connected.
- That these features are on the live site or on mainnet.
- That Ethereum checks the payment itself. It holds a copy that Axelar delivered.
- That it was tested with MetaMask, until one MetaMask transfer has gone through. The page has been proven with a scripted test wallet. If MetaMask does not work on the day, show `cctp-send.ts` in the 0:15 scene and say "a script moves it across".
