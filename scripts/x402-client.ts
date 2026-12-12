// Pays for the x402 quote endpoint the way an AI agent would.
//
//   pnpm --filter @tuladhara/scripts exec tsx x402-client.ts
//   QUOTE_URL=http://localhost:3000/api/x402/quote?usdc=250 pnpm --filter @tuladhara/scripts exec tsx x402-client.ts
//   X402_CLIENT_SECRET=S... pnpm --filter @tuladhara/scripts exec tsx x402-client.ts   # your own funded testnet account
//
// Without X402_CLIENT_SECRET it makes a throwaway testnet account, funds it with
// friendbot, buys 1 test USDC on the testnet DEX, and pays from that. Testnet only.
import { readFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { ensureUsdc, fundWithFriendbot, keypairSigner, TESTNET, toStroops } from "@tuladhara/sdk";
import { x402Client, wrapFetchWithPayment, x402HTTPClient } from "@x402/fetch";
import { createEd25519Signer } from "@x402/stellar";
import { ExactStellarScheme } from "@x402/stellar/exact/client";

const url = process.env.QUOTE_URL ?? "http://localhost:3000/api/x402/quote?usdc=100";

let secret = process.env.X402_CLIENT_SECRET;
if (!secret) {
  const deployment = JSON.parse(
    readFileSync(new URL("../deployments/testnet.json", import.meta.url), "utf8"),
  );
  const kp = Keypair.random();
  console.log(`No X402_CLIENT_SECRET: making a throwaway testnet account ${kp.publicKey()}`);
  await fundWithFriendbot(TESTNET, kp.publicKey());
  await ensureUsdc(TESTNET, deployment, keypairSigner(kp, TESTNET.passphrase), toStroops("1"));
  secret = kp.secret();
}

const signer = createEd25519Signer(secret, "stellar:testnet");
const client = new x402Client().register(
  "stellar:*",
  new ExactStellarScheme(signer, {
    url: process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org",
  }),
);
const paidFetch = wrapFetchWithPayment(fetch, client);

console.log(`Paying from ${signer.address}\nGET ${url}`);
const response = await paidFetch(url);
console.log(response.status, JSON.stringify(await response.json(), null, 2));
const settled = new x402HTTPClient(client).getPaymentSettleResponse((name) =>
  response.headers.get(name),
);
console.log("Settlement:", settled);
