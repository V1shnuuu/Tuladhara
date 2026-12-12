// Fystack stellar-wallet spike (read-only): checks that a local stack answers and that the
// login in apps/web/.env.local works, then lists the wallets and their balances. It sends nothing.
//
//   pnpm --filter @tuladhara/scripts exec tsx fystack-spike.ts
//
// It prints no secrets: not the password, not the session cookie.

import { readFileSync } from "node:fs";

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

const base = get("FYSTACK_BASE_URL").replace(/\/+$/, "");
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(base)) {
  console.error("Set FYSTACK_BASE_URL to your local stack, e.g. http://localhost:8080");
  process.exit(1);
}
if (!get("FYSTACK_EMAIL") || !get("FYSTACK_PASSWORD")) {
  console.error("Set FYSTACK_EMAIL and FYSTACK_PASSWORD (the account you registered locally).");
  process.exit(1);
}

async function main(): Promise<void> {
  const health = await fetch(`${base}/api/v1/cluster`).catch(() => null);
  console.log("cluster:", health ? health.status : "unreachable (is ./start.sh running?)");
  if (!health) process.exit(1);

  const login = await fetch(`${base}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: get("FYSTACK_EMAIL"), password: get("FYSTACK_PASSWORD") }),
  });
  console.log("login:", login.status);
  const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  if (!login.ok || !cookie) process.exit(1);

  const wallets = await fetch(`${base}/api/v1/wallets`, { headers: { cookie } });
  const body = (await wallets.json()) as { data?: Array<Record<string, unknown>> };
  for (const w of body.data ?? []) {
    console.log("wallet", w.id, w.name ?? "", w.address ?? "", w.status ?? "");
    const bal = await fetch(`${base}/api/v1/wallets/${String(w.id)}/balance`, {
      headers: { cookie },
    });
    console.log("  balance:", JSON.stringify((await bal.json()) as unknown));
  }
  console.log(
    "Set FYSTACK_WALLET_ID to the treasury wallet's id and FYSTACK_PARTNER_ADDRESS to the partner's G... address.",
  );
}

void main();
