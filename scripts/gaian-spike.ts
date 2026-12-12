// Gaian sandbox spike: answers the open questions before the payout is built.
//
//   1. Which Stellar network does chainId 148 pay on in the sandbox?
//   2. Does the sandbox take a Thai PromptPay QR?
//   3. Is the payer's market (TH) approved, or does it need KYC?
//   4. What do an order's states do after the deposit?
//
// Usage (from the repo root; keys come from apps/web/.env.local):
//   pnpm --filter @tuladhara/scripts exec tsx gaian-spike.ts          # no money moves
//   pnpm --filter @tuladhara/scripts exec tsx gaian-spike.ts --pay    # also sign and send the deposit
//
// It prints no secrets. GAIAN_USER_ID (printed on first run) goes in .env.local.

import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Horizon, Keypair, Networks, TransactionBuilder } from "@stellar/stellar-sdk";

const env: Record<string, string> = {};
try {
  for (const line of readFileSync(new URL("../apps/web/.env.local", import.meta.url), "utf8").split(
    /\r?\n/,
  )) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) env[m[1]!] = m[2]!.replace(/^["']|["']$/g, "");
  }
} catch {
  /* fall through to the checks below */
}
const get = (k: string): string => process.env[k] ?? env[k] ?? "";

const KEY = get("GAIAN_API_KEY");
const SECRET = get("GAIAN_API_SECRET");
const BASE = get("GAIAN_BASE_URL") || "https://sandbox.gaian.network";
const PAY = process.argv.includes("--pay");
if (!KEY || !SECRET) {
  console.error(
    "Set GAIAN_API_KEY and GAIAN_API_SECRET in apps/web/.env.local first (Gaian Client Admin portal).",
  );
  process.exit(1);
}

const deployment = JSON.parse(
  readFileSync(new URL("../deployments/testnet.json", import.meta.url), "utf8"),
) as {
  accounts: { operator: string };
};
const OPERATOR = deployment.accounts.operator;

// ---- signed requests (Gaian v2: HMAC over key + method + path + query + body + timestamp)

function canonical(body: unknown): string {
  if (body === undefined) return "";
  const o = body as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const k of Object.keys(o).sort()) sorted[k] = o[k];
  return JSON.stringify(sorted);
}

// The spike reads loosely typed JSON on purpose; the real client types it.
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function call(
  method: "GET" | "POST",
  path: string,
  body?: unknown,
  query = "",
): Promise<{ status: number; json: Json }> {
  const payload = canonical(body);
  const ts = Math.floor(Date.now() / 1000).toString();
  // base64url with the "=" padding kept, as the docs require
  const sig = createHmac("sha256", SECRET)
    .update(KEY + method + path + query + payload + ts)
    .digest("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
  const res = await fetch(`${BASE}${path}${query ? `?${query}` : ""}`, {
    method,
    headers: {
      "content-type": "application/json",
      "X-Gaian-Key": KEY,
      "X-Gaian-Signature": sig,
      "X-Gaian-Timestamp": ts,
      "X-Request-ID": randomUUID(),
    },
    ...(payload ? { body: payload } : {}),
  });
  const text = await res.text();
  let json: Json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text.slice(0, 300) };
  }
  return { status: res.status, json };
}

const show = (label: string, v: unknown) =>
  console.log(`\n== ${label}\n${typeof v === "string" ? v : JSON.stringify(v, null, 2)}`);

// ---- a Thai PromptPay QR (same layout as apps/web/src/lib/promptpay.ts)

function crc16(s: string): string {
  let crc = 0xffff;
  for (let i = 0; i < s.length; i++) {
    crc ^= s.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++)
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}
const tlv = (tag: string, v: string) => tag + String(v.length).padStart(2, "0") + v;
function promptPayQr(mobile: string, name: string): string {
  const proxy = ("0066" + mobile.replace(/\D/g, "").replace(/^0/, "")).padStart(13, "0");
  const body =
    tlv("00", "01") +
    tlv("01", "11") +
    tlv("29", tlv("00", "A000000677010111") + tlv("01", proxy)) +
    tlv("53", "764") +
    tlv("58", "TH") +
    tlv("59", name) +
    "6304";
  return body + crc16(body);
}

// ---- the spike

async function main() {
  console.log(
    `Gaian sandbox spike against ${BASE}${PAY ? " (will send the deposit)" : " (no money moves)"}`,
  );

  const rates = await call("GET", "/api/v2/exchange-rate", undefined, "country=TH");
  show(`exchange rate, TH (HTTP ${rates.status})`, rates.json);

  let userId = get("GAIAN_USER_ID");
  if (!userId) {
    const made = await call("POST", "/api/v2/users", {});
    show(`create user (HTTP ${made.status})`, made.json);
    userId = made.json?.data?.userId ?? "";
    if (!userId) return console.error("No userId came back; stopping.");
    console.log(
      `\nAdd GAIAN_USER_ID=${userId} to apps/web/.env.local so the next run reuses this user.`,
    );
  }

  const wallet = await call("POST", `/api/v2/users/${userId}/wallets`, {
    address: OPERATOR,
    chain: "stellar",
  });
  show(`link the operator's Stellar account (HTTP ${wallet.status})`, wallet.json);

  const markets = await call("GET", `/api/v2/users/${userId}/markets`);
  const th = markets.json?.data?.markets?.TH;
  show(`market access, TH (HTTP ${markets.status})`, th ?? markets.json);
  if (th?.status !== "APPROVED") {
    const link = await call("POST", `/api/v2/users/${userId}/kyc-url`, {});
    show(`KYC link (HTTP ${link.status})`, link.json);
    console.log(
      "\nThe payer's identity check has to be done by a person: open the link above, finish it, then run this again.",
    );
    return;
  }

  const qr = promptPayQr("0812345678", "SOMCHAI JAIDEE");
  const parsed = await call("POST", "/api/v2/parseQr", { qrString: qr, country: "TH", userId });
  show(`parse a Thai PromptPay QR (HTTP ${parsed.status})`, parsed.json);

  const quote = await call("POST", "/api/v2/quote", {
    qrString: qr,
    amount: 100,
    country: "TH",
    chainId: 148,
    settlementCurrency: "USDC",
    userId,
    fromAddress: OPERATOR,
  });
  show(`quote: 100 THB, paid in Stellar USDC (HTTP ${quote.status})`, quote.json);
  const quoteId = quote.json?.data?.quoteId as string | undefined;
  if (!quoteId) return console.error("No quote; stopping. Read the error above.");

  const order = await call("POST", "/api/v2/orders", { quoteId });
  const data = order.json?.data ?? {};
  show(`place order (HTTP ${order.status})`, {
    ...data,
    encodedTransaction: data.encodedTransaction
      ? `${String(data.encodedTransaction).slice(0, 40)}...`
      : undefined,
  });
  if (!data.encodedTransaction) return console.error("No transaction came back; stopping.");

  // Which network? Read the unsigned transaction: the asset's issuer and the
  // source account's sequence number say which ledger it was built against.
  const tx = TransactionBuilder.fromXDR(data.encodedTransaction, Networks.TESTNET);
  const info = {
    source: "source" in tx ? tx.source : undefined,
    sequence: "sequence" in tx ? tx.sequence : undefined,
    memo: "memo" in tx ? (tx.memo as { value?: unknown }).value?.toString() : undefined,
    operations: ("operations" in tx ? tx.operations : []).map((o) =>
      JSON.parse(JSON.stringify(o, (_k, v) => (typeof v === "bigint" ? v.toString() : v))),
    ),
  };
  show("the unsigned deposit transaction", info);
  for (const [name, url] of [
    ["testnet", "https://horizon-testnet.stellar.org"],
    ["mainnet", "https://horizon.stellar.org"],
  ] as const) {
    try {
      const acct = await new Horizon.Server(url).loadAccount(OPERATOR);
      console.log(`\nThe operator account exists on ${name}, sequence ${acct.sequenceNumber()}.`);
    } catch {
      console.log(`\nThe operator account does not exist on ${name}.`);
    }
  }
  console.log(
    "If the transaction's sequence is the testnet sequence plus one, the sandbox pays on testnet.",
  );

  if (!PAY)
    return console.log("\nStopping before any deposit. Re-run with --pay to sign and send it.");

  const secret = get("OPERATOR_SECRET_KEY");
  if (!secret) return console.error("OPERATOR_SECRET_KEY is not set in apps/web/.env.local.");
  tx.sign(Keypair.fromSecret(secret));
  const sent = await new Horizon.Server("https://horizon-testnet.stellar.org").submitTransaction(
    tx as never,
  );
  console.log(`\nDeposit sent on testnet: ${sent.hash}`);
  const verify = await call("POST", `/api/v2/orders/${data.orderId}/verify`, {
    transactionHash: sent.hash,
  });
  show(`verify (HTTP ${verify.status})`, verify.json);

  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    const st = await call("GET", `/api/v2/orders/${data.orderId}`);
    const d = st.json?.data;
    console.log(`order ${d?.orderId}: ${d?.status} ${d?.statusLabel}`);
    if ([10, 20, 21, 22].includes(d?.status)) return show("final order", d);
  }
  console.log("Still not terminal after 90 s; that is an answer too.");
}

main().catch((e) => {
  console.error("Spike failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
