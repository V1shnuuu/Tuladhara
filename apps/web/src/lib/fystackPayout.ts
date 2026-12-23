// The Fystack payout leg (ADR-011): an MPC wallet sends the payment's USDC to the payout partner
// address on testnet, and the operator records that transaction's hash as the order id. The baht
// leg stays simulated, so this never claims a baht payout.
//
// Local only: this runs when fystackConfig() is set, never on the hosted site, which has no
// writable disk. Each payment gets one journal file, claimed before anything is sent.

import { promises as fs } from "node:fs";
import path from "node:path";
import { fromStroops, fystackOrderId, TESTNET, toStroops } from "@tuladhara/sdk";
import { fystack, FystackError, type FystackClient, type FystackConfig } from "./fystack";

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
  /** The network name and the remittance contract address: together with the payment id they identify one payout. */
  network: string;
  contract: string;
  client?: FystackClient;
  /** Horizon, to check the transaction really is on the public testnet ledger. */
  fetch?: typeof fetch;
  horizonUrl?: string;
  timeoutMs?: number;
  /** Where the journal files live. Defaults to .data/payouts under the working directory. */
  journalDir?: string;
}

type State = "sending" | "sent" | "settled";

interface Entry {
  network: string;
  contract: string;
  paymentId: string;
  usdcStroops: string;
  destination: string;
  state: State;
  walletTxId?: string;
  hash?: string;
  createdAt: string;
  updatedAt: string;
}

const MAX_MEMO_BYTES = 28;
const STUCK =
  "A payout for this payment may already have been sent. Check the treasury wallet and the ledger before trying again.";

/** The memo on the USDC transfer: the contract's last 6 characters tell redeployed contracts apart. */
export function payoutMemo(contract: string, paymentId: bigint): string {
  const memo = `tuladhara ${contract.slice(-6)} ${paymentId}`;
  if (Buffer.byteLength(memo) > MAX_MEMO_BYTES)
    throw new SettleRefused(409, "This payment id is too large for the payout memo.");
  return memo;
}

/**
 * Send `usdcStroops` from the Fystack treasury, wait until it confirms, check it on Horizon and
 * return the order id to record. Throws `SettleRefused` and sends nothing when the amount is over
 * the ceiling or the journal already holds a payout for this payment.
 */
export async function settleWithFystack(
  cfg: FystackConfig,
  paymentId: bigint,
  usdcStroops: bigint,
  ceilingStroops: bigint,
  deps: SettleDeps,
): Promise<string> {
  if (usdcStroops <= 0n || usdcStroops > ceilingStroops)
    throw new SettleRefused(409, "This payment is over what the payout wallet may send.");
  const memo = payoutMemo(deps.contract, paymentId);

  const client = deps.client ?? fystack(cfg);
  // Before the claim, so a wallet that is down leaves nothing behind and can be retried.
  try {
    await client.login();
  } catch (e) {
    if (e instanceof FystackError) throw new SettleRefused(502, e.message);
    throw e;
  }

  const dir = deps.journalDir ?? path.join(process.cwd(), ".data", "payouts");
  const file = path.join(
    dir,
    `${deps.network.replace(/[^a-z0-9]+/gi, "-")}-${deps.contract}-${paymentId}.json`,
  );
  const now = new Date().toISOString();
  let entry: Entry = {
    network: deps.network,
    contract: deps.contract,
    paymentId: paymentId.toString(),
    usdcStroops: usdcStroops.toString(),
    destination: cfg.partner,
    state: "sending",
    createdAt: now,
    updatedAt: now,
  };
  if (!(await claim(dir, file, entry))) return recover(cfg, file, entry, memo, deps);

  // From here on nothing releases the claim, whatever fails: a lost reply, a timeout or a failed
  // check can all follow a real send, and a retry could then pay twice. A person checks instead.
  try {
    const tx = await client.sendUsdc(fromStroops(usdcStroops), memo);
    entry = await save(file, { ...entry, state: "sent", walletTxId: tx.id });
    const done = await client.waitConfirmed(tx.id, deps.timeoutMs);
    const hash = done.txHash?.toLowerCase();
    if (!hash || !/^[0-9a-f]{64}$/.test(hash))
      throw new SettleRefused(502, "The payout wallet did not report a transaction hash.");
    await assertOnLedger(hash, cfg, memo, usdcStroops, deps);
    await save(file, { ...entry, state: "settled", hash });
    return fystackOrderId(hash);
  } catch (e) {
    if (e instanceof SettleRefused) throw e;
    if (e instanceof FystackError) throw new SettleRefused(502, `${e.message} ${STUCK}`);
    throw new SettleRefused(502, STUCK);
  }
}

/** Create the journal file only if it is new, and flush it to disk before anything is sent. */
async function claim(dir: string, file: string, entry: Entry): Promise<boolean> {
  try {
    await fs.mkdir(dir, { recursive: true });
    const fh = await fs.open(file, "wx");
    try {
      await fh.writeFile(JSON.stringify(entry));
      await fh.sync();
    } finally {
      await fh.close();
    }
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw new SettleRefused(500, "The payout could not be recorded, so nothing was sent.");
  }
}

/** Replace the journal file safely: write a temp file, flush it, rename it over the old one. */
async function save(file: string, next: Entry): Promise<Entry> {
  const entry = { ...next, updatedAt: new Date().toISOString() };
  const tmp = `${file}.tmp`;
  const fh = await fs.open(tmp, "w");
  try {
    await fh.writeFile(JSON.stringify(entry));
    await fh.sync();
  } finally {
    await fh.close();
  }
  await replace(tmp, file);
  return entry;
}

const BUSY = new Set(["EPERM", "EACCES", "EBUSY"]);

/**
 * Atomic rename over `file`. Windows refuses it while another call has the file open for reading
 * (`recover`), so that is retried briefly; anything else, or a file that stays busy, throws.
 */
async function replace(tmp: string, file: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fs.rename(tmp, file);
    } catch (e) {
      if (attempt >= 5 || !BUSY.has((e as NodeJS.ErrnoException).code ?? "")) throw e;
      await new Promise((r) => setTimeout(r, 50));
    }
  }
}

/** An entry exists: only a settled payout for the same amount and destination is handed back, never sent again. */
async function recover(
  cfg: FystackConfig,
  file: string,
  want: Entry,
  memo: string,
  deps: SettleDeps,
): Promise<string> {
  let old: Partial<Entry> | null;
  try {
    old = JSON.parse(await fs.readFile(file, "utf8")) as Partial<Entry>;
  } catch {
    old = null;
  }
  const hash = old?.hash;
  if (
    old?.state !== "settled" ||
    old.usdcStroops !== want.usdcStroops ||
    old.destination !== want.destination ||
    typeof hash !== "string" ||
    !/^[0-9a-f]{64}$/.test(hash)
  )
    throw new SettleRefused(409, STUCK);
  await assertOnLedger(hash, cfg, memo, BigInt(want.usdcStroops), deps);
  return fystackOrderId(hash);
}

interface HorizonTx {
  successful?: boolean;
  memo_type?: string;
  memo?: string;
}
interface HorizonOp {
  type?: string;
  from?: string;
  to?: string;
  asset_code?: string;
  asset_issuer?: string;
  amount?: string;
}

/**
 * Check on Horizon that `hash` is one successful transaction that paid exactly what we asked for:
 * our memo, one payment operation, the right asset, amount and destination (and sender, when the
 * treasury address is configured).
 */
export async function assertOnLedger(
  hash: string,
  cfg: FystackConfig,
  memo: string,
  usdcStroops: bigint,
  deps: Pick<SettleDeps, "fetch" | "horizonUrl">,
): Promise<void> {
  const doFetch = deps.fetch ?? fetch;
  const base = `${deps.horizonUrl ?? TESTNET.horizonUrl}/transactions/${hash.toLowerCase()}`;
  let ok = false;
  try {
    const txRes = await doFetch(base);
    const opsRes = txRes.ok ? await doFetch(`${base}/operations`) : null;
    if (txRes.ok && opsRes?.ok) {
      const tx = (await txRes.json()) as HorizonTx;
      const records = ((await opsRes.json()) as { _embedded?: { records?: HorizonOp[] } })._embedded
        ?.records;
      const op = records?.length === 1 ? records[0]! : null;
      ok =
        tx.successful === true &&
        tx.memo_type === "text" &&
        tx.memo === memo &&
        op !== null &&
        op.type === "payment" &&
        op.to === cfg.partner &&
        op.asset_code === cfg.assetCode &&
        op.asset_issuer === cfg.assetIssuer &&
        typeof op.amount === "string" &&
        toStroops(op.amount) === usdcStroops &&
        (!cfg.treasury || op.from === cfg.treasury);
    }
  } catch {
    ok = false;
  }
  if (!ok)
    throw new SettleRefused(
      502,
      "The payout transaction on the Stellar testnet does not match what was sent.",
    );
}
