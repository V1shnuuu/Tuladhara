// Pays for the MPP quote endpoint the way an AI agent would.
//
//   pnpm --filter @tuladhara/scripts exec tsx mpp-client.ts
//   QUOTE_URL=http://localhost:3000/api/mpp/quote?usdc=150 pnpm --filter @tuladhara/scripts exec tsx mpp-client.ts
//   MPP_CLIENT_SECRET=S... pnpm --filter @tuladhara/scripts exec tsx mpp-client.ts   # your own funded testnet account
//
// Without MPP_CLIENT_SECRET it makes a throwaway testnet account, funds it with
// friendbot, buys 1 test USDC on the testnet DEX, and pays from that. Testnet only.
// Needs `pnpm build` first (@tuladhara/mpp and @tuladhara/sdk).
import { readFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { createPayingFetch, receiptTransaction } from "@tuladhara/mpp/client";
import { ensureUsdc, fundWithFriendbot, keypairSigner, TESTNET, toStroops } from "@tuladhara/sdk";

const url = process.env.QUOTE_URL ?? "http://localhost:3000/api/mpp/quote?usdc=100";

let secret = process.env.MPP_CLIENT_SECRET;
if (!secret) {
  const deployment = JSON.parse(
    readFileSync(new URL("../deployments/testnet.json", import.meta.url), "utf8"),
  );
  const kp = Keypair.random();
  console.log(`No MPP_CLIENT_SECRET: making a throwaway testnet account ${kp.publicKey()}`);
  await fundWithFriendbot(TESTNET, kp.publicKey());
  await ensureUsdc(TESTNET, deployment, keypairSigner(kp, TESTNET.passphrase), toStroops("1"));
  secret = kp.secret();
}

console.log(`Paying from ${Keypair.fromSecret(secret).publicKey()}\nGET ${url}`);
const response = await createPayingFetch(secret)(url);
console.log(response.status, await response.text());
const hash = receiptTransaction(response);
if (hash) console.log(`Settlement: https://stellar.expert/explorer/testnet/tx/${hash}`);
else {
  console.log("No payment receipt: the quote was not sold.");
  process.exitCode = 1;
}
