// Reviewer console for disputed payments (the family reported a shortfall).
//
//   pnpm --filter @tuladhara/scripts arbiter              # list disputes
//   pnpm --filter @tuladhara/scripts arbiter <id> <usdc>  # resolve: <usdc> back to the sender, the rest to the operator
//
// Signs with the Stellar CLI identity tuladhara-arbiter.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import {
  fromStroops,
  keypairSigner,
  TESTNET,
  toStroops,
  Tuladhara,
  type Deployment,
} from "@tuladhara/sdk";

const deployment = JSON.parse(
  readFileSync(new URL("../deployments/testnet.json", import.meta.url), "utf8"),
) as Deployment;
const t = new Tuladhara(TESTNET, deployment);
const baht = (minor: bigint) => `฿${(Number(minor) / 100).toFixed(2)}`;

async function list(): Promise<void> {
  const count = Number(await t.count());
  let found = 0;
  for (let n = 1; n <= count; n++) {
    const r = await t.get(BigInt(n));
    if (r.state !== "Disputed") continue;
    found++;
    const gap = r.paid_local_minor - r.delivered_local_minor;
    const suggested = (r.usdc_amount * gap) / r.paid_local_minor;
    console.log(
      `#${n}  ${fromStroops(r.usdc_amount)} USDC  paid ${baht(r.paid_local_minor)}  arrived ${baht(r.delivered_local_minor)}  guaranteed ${baht(r.guaranteed_min_local_minor)}  gap ${baht(gap)} ~ ${fromStroops(suggested)} USDC`,
    );
  }
  if (!found) console.log("No disputed payments.");
}

async function resolve(id: bigint, toSenderUsdc: string): Promise<void> {
  const r = await t.get(id);
  if (r.state !== "Disputed") throw new Error(`#${id} is ${r.state}, not Disputed`);
  const toSender = toStroops(toSenderUsdc);
  if (toSender > r.usdc_amount)
    throw new Error(`cannot return more than the ${fromStroops(r.usdc_amount)} USDC in escrow`);
  const secret = execFileSync("stellar", ["keys", "secret", "tuladhara-arbiter"], {
    encoding: "utf8",
  }).trim();
  const arbiter = keypairSigner(Keypair.fromSecret(secret), TESTNET.passphrase);
  const sent = await t.resolve(arbiter, id, toSender, r.usdc_amount - toSender);
  console.log(
    `Resolved #${id}: ${fromStroops(toSender)} USDC to the sender, ${fromStroops(r.usdc_amount - toSender)} to the operator.`,
  );
  console.log(`${TESTNET.explorer}/tx/${sent.hash}`);
}

const [id, usdc] = process.argv.slice(2).filter((a) => a !== "--");
(id && usdc ? resolve(BigInt(id), usdc) : list()).catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
