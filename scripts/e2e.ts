// End-to-end transfers on Stellar testnet, against the deployed contracts.
//
//   pnpm --filter @tuladhara/scripts e2e
//
// Fresh sender and recipient accounts are created with friendbot; the sender
// buys test USDC on the DEX. The operator and arbiter sign with the keys in the
// Stellar CLI keystore (identities tuladhara-operator / tuladhara-arbiter).
// Payouts are reported by the operator without a fiat partner (Gaian is not
// connected yet); every on-chain check runs for real.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import {
  ensureUsdc,
  fundWithFriendbot,
  keypairSigner,
  TESTNET,
  Tuladhara,
  toStroops,
  type Deployment,
  type Signer,
} from "@tuladhara/sdk";

const deployment = JSON.parse(
  readFileSync(new URL("../deployments/testnet.json", import.meta.url), "utf8"),
) as Deployment;
const t = new Tuladhara(TESTNET, deployment);

function cliSigner(identity: string): Signer {
  const secret = execFileSync("stellar", ["keys", "secret", identity], { encoding: "utf8" }).trim();
  return keypairSigner(Keypair.fromSecret(secret), TESTNET.passphrase);
}

function step(label: string, hash?: string): void {
  console.log(`  ✓ ${label}${hash ? `  ${TESTNET.explorer}/tx/${hash}` : ""}`);
}

async function newAccount(label: string): Promise<Signer> {
  const kp = Keypair.random();
  await fundWithFriendbot(TESTNET, kp.publicKey());
  step(`${label} ${kp.publicKey()} funded by friendbot`);
  return keypairSigner(kp, TESTNET.passphrase);
}

async function openAndPay(
  sender: Signer,
  recipient: Signer,
  operator: Signer,
  usdc: string,
): Promise<{ id: bigint; quoted: bigint; minimum: bigint }> {
  const stroops = toStroops(usdc);
  const { marketMinor } = await t.market(stroops);
  const quoted = (marketMinor * 9_950n) / 10_000n; // 0.50% under market
  const minimum = (quoted * 99n) / 100n;
  const opened = await t.open(sender, {
    recipient: recipient.address,
    usdcStroops: stroops,
    quotedMinor: quoted,
    maxSpreadBps: 100,
    minimumMinor: minimum,
    quoteExpiresAt: Math.floor(Date.now() / 1000) + 120,
    quoteId: `e2e-${Date.now()}`,
  });
  const id = opened.value;
  step(
    `open #${id}: ${usdc} USDC, market ฿${Number(marketMinor) / 100}, quoted ฿${Number(quoted) / 100}`,
    opened.hash,
  );
  const escrow = await t.attachEscrow(operator, id);
  step(`attach_escrow -> ${escrow.value}`, escrow.hash);
  step("fund", (await t.fund(sender, id)).hash);
  step("mark_paid", (await t.markPaid(operator, id, `e2e-order-${id}-${Date.now()}`, quoted)).hash);
  return { id, quoted, minimum };
}

async function main(): Promise<void> {
  const operator = cliSigner("tuladhara-operator");
  const arbiter = cliSigner("tuladhara-arbiter");
  const sender = await newAccount("sender");
  const recipient = await newAccount("recipient");
  step(
    "sender holds test USDC",
    (await ensureUsdc(TESTNET, deployment, sender, toStroops("10"))) ?? undefined,
  );

  console.log("\nHappy path: family confirms, escrow releases, receipt written");
  const a = await openAndPay(sender, recipient, operator, "2");
  step("attest_delivery (full amount)", (await t.attestDelivery(recipient, a.id, a.quoted)).hash);
  step("finalize", (await t.finalize(operator, a.id)).hash);
  const ra = await t.get(a.id);
  const receiptA = await t.receipt(a.id);
  if (ra.state !== "Finalized" || receiptA.basis !== "Recipient")
    throw new Error(`unexpected ${ra.state}/${receiptA.basis}`);
  step(
    `state ${ra.state}; receipt spread paid ${receiptA.spread_paid_bps} bps, basis ${receiptA.basis}`,
  );

  console.log("\nShortfall: family reports less, reviewer splits the escrow");
  const b = await openAndPay(sender, recipient, operator, "1");
  step("attest_delivery (short)", (await t.attestDelivery(recipient, b.id, b.minimum - 500n)).hash);
  if ((await t.get(b.id)).state !== "Disputed") throw new Error("expected Disputed");
  const back = toStroops("0.1");
  step(
    "resolve (0.1 USDC back to sender)",
    (await t.resolve(arbiter, b.id, back, toStroops("1") - back)).hash,
  );
  const receiptB = await t.receipt(b.id);
  if ((await t.get(b.id)).state !== "Resolved" || receiptB.basis !== "Arbiter")
    throw new Error("expected Resolved by Arbiter");
  step(`state Resolved; receipt basis ${receiptB.basis}`);

  console.log("\nRefusals the contracts must make");
  try {
    await t.attestDelivery(recipient, a.id, 1n);
    throw new Error("attest on a finalized payment was accepted");
  } catch (e) {
    if ((e as { code?: number }).code !== 301) throw e;
    step("second attest on a closed payment -> BadState (301)");
  }
  try {
    const stroops = toStroops("1");
    const { marketMinor } = await t.market(stroops);
    await t.open(sender, {
      recipient: recipient.address,
      usdcStroops: stroops,
      quotedMinor: (marketMinor * 9_000n) / 10_000n, // 10% under market
      maxSpreadBps: 100,
      minimumMinor: 0n,
      quoteExpiresAt: Math.floor(Date.now() / 1000) + 120,
      quoteId: "e2e-bad",
    });
    throw new Error("a 10% spread was accepted");
  } catch (e) {
    if ((e as { code?: number }).code !== 106) throw e;
    step("open at 10% under market with a 1% limit -> SpreadExceeded (106)");
  }

  const s = await t.stats();
  console.log(
    `\nReceipts contract: ${s.count} receipts, ${Number(s.totalUsdc) / 1e7} USDC settled.`,
  );
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
