// Gaian: the payout partner (ADR-010). Server side only: the secret signs every
// request and must never reach the browser.
//
// A payout is quote (120 s, single use), order, a Stellar USDC deposit from the
// operator's account, verify with the transaction hash, then poll the order
// until it is terminal. Docs: https://developer.gaian.network/v2/introduction

import { createHmac, randomUUID } from "node:crypto";

export interface GaianConfig {
  key: string;
  secret: string;
  base: string;
  /** The Gaian user the operator pays as (it has passed KYC). */
  userId: string;
  fetch?: typeof fetch;
}

/** Null unless every setting is present, so the simulated payout keeps working without Gaian. */
export function gaianConfig(
  env: Record<string, string | undefined> = process.env,
): GaianConfig | null {
  const key = env.GAIAN_API_KEY;
  const secret = env.GAIAN_API_SECRET;
  const userId = env.GAIAN_USER_ID;
  if (!key || !secret || !userId) return null;
  const base = env.GAIAN_BASE_URL || "https://sandbox.gaian.network";
  // This project only ever talks to Gaian's sandbox; a production URL would move real money.
  if (!/^https:\/\/[^/]*sandbox[^/]*(\/|$)/i.test(base)) return null;
  return { key, secret, userId, base };
}

/** Stellar's chain id in Gaian's API. It settles in USDC only. */
export const STELLAR_CHAIN_ID = 148;

/** Order states from which an order does not move again: completed, failed, cancelled, expired. */
export const TERMINAL = new Set([10, 20, 21, 22]);
export const COMPLETED = 10;

export class GaianError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "GaianError";
  }
}

const FRIENDLY: Record<string, string> = {
  QR_INVALID: "The PromptPay code could not be read.",
  QR_COUNTRY_MISMATCH: "That code is not a Thai PromptPay code.",
  USER_NOT_ELIGIBLE: "The payout partner has not approved this account for Thailand yet.",
  CONFLICT: "The payout quote expired. Try again.",
  RATE_LIMITED: "The payout partner is busy. Try again in a moment.",
  RATE_UNAVAILABLE: "The payout partner has no baht rate right now.",
  ERR_PAYMENT_UNAVAILABLE: "Baht payouts are unavailable right now.",
  ACCOUNT_INVALID: "The PromptPay account could not be verified.",
  AUTH_FAILED: "The payout partner did not accept our credentials.",
};

// ---- signing ---------------------------------------------------------------

/** Top-level keys sorted, compact: the gateway signs this form, so it is also what we send. */
export function canonicalBody(body: Record<string, unknown> | undefined): string {
  if (!body) return "";
  const sorted: Record<string, unknown> = {};
  for (const k of Object.keys(body).sort()) sorted[k] = body[k];
  return JSON.stringify(sorted);
}

/** HMAC-SHA256 over key + method + path + query + body + timestamp, base64url with the "=" padding kept. */
export function sign(
  cfg: Pick<GaianConfig, "key" | "secret">,
  method: string,
  path: string,
  query: string,
  body: string,
  timestamp: string,
): string {
  return createHmac("sha256", cfg.secret)
    .update(cfg.key + method + path + query + body + timestamp)
    .digest("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

async function call<T>(
  cfg: GaianConfig,
  method: "GET" | "POST",
  path: string,
  body?: Record<string, unknown>,
): Promise<T> {
  const payload = canonicalBody(body);
  const timestamp = Math.floor(Date.now() / 1000).toString();
  let res: Response;
  try {
    res = await (cfg.fetch ?? fetch)(`${cfg.base}${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        "X-Gaian-Key": cfg.key,
        "X-Gaian-Signature": sign(cfg, method, path, "", payload, timestamp),
        "X-Gaian-Timestamp": timestamp,
        // Documented as optional, but the sandbox gateway rejects requests without it.
        "X-Request-ID": randomUUID(),
      },
      ...(payload ? { body: payload } : {}),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new GaianError("UNREACHABLE", "The payout partner did not answer.", 503);
  }
  let json: {
    success?: boolean;
    data?: T;
    error?: { code?: string; message?: string };
    message?: string;
  } = {};
  try {
    json = (await res.json()) as typeof json;
  } catch {
    /* an empty or non-JSON body is handled below */
  }
  if (!res.ok || json.success === false) {
    const code =
      json.error?.code ??
      (res.status === 401 ? "AUTH_FAILED" : res.status === 429 ? "RATE_LIMITED" : "FAILED");
    throw new GaianError(
      code,
      FRIENDLY[code] ??
        json.error?.message ??
        json.message ??
        "The payout partner refused the request.",
      res.status,
    );
  }
  if (json.data === undefined)
    throw new GaianError("FAILED", "The payout partner sent an empty answer.", 502);
  return json.data;
}

// ---- the payout ------------------------------------------------------------

export interface Quote {
  quoteId: string;
  /** What the family receives, in baht. */
  fiatAmount: number;
  fiatCurrency: string;
  /** USDC the payer must send, fees included. */
  settlementAmount: string;
  exchangeRate: string;
  protocolFeeUsd: string;
  minimumFeeUsd: string;
  expiresAt: string;
}

export interface Order {
  orderId: string;
  status: number;
  statusLabel: string;
  depositAddress: string;
  /** Unsigned Stellar transaction, base64 XDR, memo already set. */
  encodedTransaction: string;
  memo?: string;
  expiresAt: string;
  settlementAmount: string;
}

export interface OrderStatus {
  orderId: string;
  status: number;
  statusLabel: string;
  transactionHash?: string;
  fiatAmount: number;
  fiatCurrency: string;
  settlementAmount: string;
}

/** Baht, from our minor units (satang). */
export function thbFromMinor(minor: bigint): number {
  return Number(minor) / 100;
}

/** Baht in minor units (satang), rounded. */
export function minorFromThb(thb: number): bigint {
  return BigInt(Math.round(thb * 100));
}

/** Lock a price for paying `thbMinor` baht to a PromptPay QR, funded in Stellar USDC from `payer`. */
export function quoteThb(
  cfg: GaianConfig,
  args: { qr: string; thbMinor: bigint; payer: string },
): Promise<Quote> {
  return call<Quote>(cfg, "POST", "/api/v2/quote", {
    qrString: args.qr,
    amount: thbFromMinor(args.thbMinor),
    country: "TH",
    chainId: STELLAR_CHAIN_ID,
    settlementCurrency: "USDC",
    userId: cfg.userId,
    fromAddress: args.payer,
  });
}

export function placeOrder(cfg: GaianConfig, quoteId: string): Promise<Order> {
  return call<Order>(cfg, "POST", "/api/v2/orders", { quoteId });
}

export function verifyOrder(
  cfg: GaianConfig,
  orderId: string,
  transactionHash: string,
): Promise<{ status: number; statusLabel: string }> {
  return call(cfg, "POST", `/api/v2/orders/${encodeURIComponent(orderId)}/verify`, {
    transactionHash,
  });
}

export function orderStatus(cfg: GaianConfig, orderId: string): Promise<OrderStatus> {
  return call<OrderStatus>(cfg, "GET", `/api/v2/orders/${encodeURIComponent(orderId)}`);
}

/** Poll until the order is terminal or `timeoutMs` passes; returns the last status seen. */
export async function waitForOrder(
  cfg: GaianConfig,
  orderId: string,
  opts: { timeoutMs?: number; intervalMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<OrderStatus> {
  const {
    timeoutMs = 60_000,
    intervalMs = 3_000,
    sleep = (ms) => new Promise<void>((r) => setTimeout(r, ms)),
  } = opts;
  const started = Date.now();
  let last = await orderStatus(cfg, orderId);
  while (!TERMINAL.has(last.status) && Date.now() - started < timeoutMs) {
    await sleep(intervalMs);
    last = await orderStatus(cfg, orderId);
  }
  return last;
}
