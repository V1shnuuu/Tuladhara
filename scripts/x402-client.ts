// Pays for the x402 quote endpoint the way an AI agent would.
//   X402_CLIENT_SECRET=S... [QUOTE_URL=http://localhost:3000/api/x402/quote?usdc=250] pnpm --filter @tuladhara/scripts exec tsx x402-client.ts
// The client account needs testnet XLM and a little testnet USDC (price is $0.001).
import { x402Client, wrapFetchWithPayment, x402HTTPClient } from "@x402/fetch";
import { createEd25519Signer } from "@x402/stellar";
import { ExactStellarScheme } from "@x402/stellar/exact/client";

const secret = process.env.X402_CLIENT_SECRET;
if (!secret) throw new Error("Set X402_CLIENT_SECRET to a funded testnet secret key (S...).");
const url = process.env.QUOTE_URL ?? "http://localhost:3000/api/x402/quote?usdc=100";

const signer = createEd25519Signer(secret, "stellar:testnet");
const client = new x402Client().register(
  "stellar:*",
  new ExactStellarScheme(signer, { url: process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org" }),
);
const paidFetch = wrapFetchWithPayment(fetch, client);

console.log(`Paying from ${signer.address}\nGET ${url}`);
const response = await paidFetch(url);
console.log(response.status, JSON.stringify(await response.json(), null, 2));
const settled = new x402HTTPClient(client).getPaymentSettleResponse((name) => response.headers.get(name));
console.log("Settlement:", settled);
