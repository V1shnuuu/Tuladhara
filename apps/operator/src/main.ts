// Operator watcher: settles what time alone settles.
//
//   pnpm --filter @tuladhara/operator start            # loop, every 60 s
//   pnpm --filter @tuladhara/operator start -- --once  # one pass
//
// - Delivered               -> finalize (normally done right after the family confirms)
// - Paid, challenge closed  -> finalize_unchallenged (family stayed silent 24 h)
// - Funded, pay window over -> refund_unpaid (no payout within 1 h; USDC back to sender)
// - Disputed, arbiter silent 7 days -> refund_disputed (USDC back to sender)
//
// Signs with OPERATOR_SECRET_KEY, or the Stellar CLI identity tuladhara-operator.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { Keypair, rpc } from "@stellar/stellar-sdk";
import {
  balances,
  keypairSigner,
  TESTNET,
  Tuladhara,
  type Deployment,
  type Signer,
} from "@tuladhara/sdk";
import pino from "pino";
import { due } from "./due.js";

const log = pino({ name: "operator" });
const deployment = JSON.parse(
  readFileSync(new URL("../../../deployments/testnet.json", import.meta.url), "utf8"),
) as Deployment;
const t = new Tuladhara(TESTNET, deployment);

function signer(): Signer {
  const secret =
    process.env.OPERATOR_SECRET_KEY ??
    execFileSync("stellar", ["keys", "secret", "tuladhara-operator"], { encoding: "utf8" }).trim();
  const kp = Keypair.fromSecret(secret);
  if (kp.publicKey() !== deployment.accounts.operator)
    throw new Error("operator key does not match deployments/testnet.json");
  return keypairSigner(kp, TESTNET.passphrase);
}

/** Ledger close time: deadlines are checked against it, not the local clock. */
async function ledgerTime(): Promise<number> {
  const latest = await new rpc.Server(TESTNET.rpcUrl).getLatestLedger();
  const ledger = await new rpc.Server(TESTNET.rpcUrl).getLedgers({
    startLedger: latest.sequence,
    pagination: { limit: 1 },
  });
  return Number(ledger.ledgers[0]?.ledgerCloseTime ?? Math.floor(Date.now() / 1000));
}

async function pass(op: Signer): Promise<void> {
  const count = Number(await t.count());
  const now = await ledgerTime();
  let acted = 0;
  for (let n = 1; n <= count; n++) {
    const id = BigInt(n);
    const r = await t.get(id);
    const action = due(r, now);
    if (!action) continue;
    try {
      const sent =
        action === "finalize"
          ? await t.finalize(op, id)
          : action === "finalize_unchallenged"
            ? await t.finalizeUnchallenged(op, id)
            : action === "refund_disputed"
              ? await t.refundDisputed(op, id)
              : await t.refundUnpaid(op, id);
      acted++;
      log.info({ id: n, action, tx: `${TESTNET.explorer}/tx/${sent.hash}` }, "settled");
    } catch (e) {
      log.warn({ id: n, action, err: e instanceof Error ? e.message : e }, "could not settle");
    }
  }
  log.info({ scanned: count, acted }, "pass complete");
  const { xlm } = await balances(TESTNET, deployment, op.address);
  const lowXlm = BigInt(Number(process.env.OPERATOR_WARN_XLM ?? "500")) * 10_000_000n;
  if (xlm < lowXlm)
    log.warn(
      { xlm: Number(xlm) / 1e7, fund: `${TESTNET.friendbotUrl}?addr=${op.address}` },
      "operator is low on XLM for fees",
    );
}

async function main(): Promise<void> {
  const op = signer();
  const once = process.argv.includes("--once");
  log.info(
    { operator: op.address, remittance: deployment.contracts.remittance, once },
    "operator watcher started",
  );
  for (;;) {
    try {
      await pass(op);
    } catch (e) {
      log.error({ err: e instanceof Error ? e.message : e }, "pass failed");
    }
    if (once) return;
    await new Promise((r) => setTimeout(r, 60_000));
  }
}

void main();
