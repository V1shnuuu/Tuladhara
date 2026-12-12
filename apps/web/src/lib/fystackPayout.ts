// The Fystack payout leg (ADR-011): an MPC wallet sends the payment's USDC to the payout partner
// address on testnet, and the operator records that transaction's hash as the order id. The baht
// leg stays simulated, so this never claims a baht payout.

import { fromStroops, fystackOrderId, TESTNET } from "@tuladhara/sdk";
import { fystack, FystackError, type FystackClient, type FystackConfig } from "./fystack";

/** Payment ids whose USDC may already be on its way: one payment sends at most once per server run. */
const started = new Set<string>();

export class SettleRefused extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "SettleRefused";
  }
}

export interface SettleDeps {
  client?: FystackClient;
  /** Horizon, to check the transaction really is on the public testnet ledger. */
  fetch?: typeof fetch;
  horizonUrl?: string;
  timeoutMs?: number;
}

/**
 * Send `usdcStroops` from the Fystack treasury, wait until it confirms, check it on Horizon and
 * return the order id to record. Throws `SettleRefused` and sends nothing when the amount is over
 * the ceiling or a send for this payment was already started.
 */
export async function settleWithFystack(
  cfg: FystackConfig,
  paymentId: bigint,
  usdcStroops: bigint,
  ceilingStroops: bigint,
  deps: SettleDeps = {},
): Promise<string> {
  const key = paymentId.toString();
  if (usdcStroops <= 0n || usdcStroops > ceilingStroops)
    throw new SettleRefused(409, "This payment is over what the payout wallet may send.");
  if (started.has(key))
    throw new SettleRefused(409, "A payout for this payment is already in progress.");
  started.add(key);

  const client = deps.client ?? fystack(cfg);
  let sent = false;
  try {
    const tx = await client.sendUsdc(fromStroops(usdcStroops), `tuladhara ${key}`);
    sent = true;
    const done = await client.waitConfirmed(tx.id, deps.timeoutMs);
    const hash = done.txHash;
    if (!hash || !/^[0-9a-f]{64}$/i.test(hash))
      throw new SettleRefused(502, "The payout wallet did not report a transaction hash.");
    await assertOnLedger(hash, deps);
    return fystackOrderId(hash.toLowerCase());
  } catch (e) {
    // Before anything was sent it is safe to try again; after, a retry could pay twice.
    if (!sent) started.delete(key);
    if (e instanceof SettleRefused) throw e;
    if (e instanceof FystackError) throw new SettleRefused(502, e.message);
    throw e;
  }
}

async function assertOnLedger(hash: string, deps: SettleDeps): Promise<void> {
  const doFetch = deps.fetch ?? fetch;
  const base = deps.horizonUrl ?? TESTNET.horizonUrl;
  let ok = false;
  try {
    const res = await doFetch(`${base}/transactions/${hash.toLowerCase()}`);
    if (res.ok) ok = ((await res.json()) as { successful?: boolean }).successful === true;
  } catch {
    ok = false;
  }
  if (!ok)
    throw new SettleRefused(502, "The payout transaction is not confirmed on the Stellar testnet.");
}

/** Forget every started payout (tests only). */
export function resetSettleGuard(): void {
  started.clear();
}
