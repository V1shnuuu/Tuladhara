// Bringing USDC from Ethereum Sepolia to Stellar testnet (Circle CCTP): the
// decisions, the saved record of an unfinished burn, and the polling of
// /api/chain/cctp. The Ethereum side, with viem, is in cctpWallet.ts and is
// loaded only when used.
//
// The rule throughout: never burn twice, and once a burn is sent never say
// that nothing moved unless the chain has shown it.

import { maxFeeFor, parseCctpAmount, type Hex } from "@tuladhara/sdk";
import { LIMITS } from "./config";

/** An EIP-1193 provider, announced over EIP-6963. */
export interface EthereumProvider {
  request(args: { method: string; params?: unknown }): Promise<unknown>;
}

export interface EthereumWallet {
  id: string;
  name: string;
  provider: EthereumProvider;
}

/** Call `found` with the Ethereum wallets in this browser as they announce themselves. */
export function discoverWallets(found: (all: EthereumWallet[]) => void): () => void {
  const all = new Map<string, EthereumWallet>();
  const onAnnounce = (e: Event) => {
    const d = (e as CustomEvent).detail as {
      info?: { uuid?: string; name?: string };
      provider?: EthereumProvider;
    };
    if (!d?.info?.uuid || !d.info.name || !d.provider) return;
    all.set(d.info.uuid, { id: d.info.uuid, name: d.info.name, provider: d.provider });
    found([...all.values()]);
  };
  window.addEventListener("eip6963:announceProvider", onAnnounce);
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  return () => window.removeEventListener("eip6963:announceProvider", onAnnounce);
}

// ---- amounts ----------------------------------------------------------------
// All in CCTP's 6 decimals.

/** A typed amount, with grouped commas as parseThb takes them, up to the app's limit. */
export function parseBridgeAmount(text: string): { units: bigint } | { error: string } {
  const typed = text.trim();
  const plain = /^\d{1,3}(,\d{3})+(\.\d*)?$/.test(typed) ? typed.replaceAll(",", "") : typed;
  let units: bigint;
  try {
    units = parseCctpAmount(plain);
  } catch {
    return { error: "Enter an amount like 25 or 25.50." };
  }
  if (units > BigInt(LIMITS.maxUsdc) * 1_000_000n)
    return { error: `This test version has a small limit: ${LIMITS.maxUsdc} USDC at a time.` };
  return { units };
}

/** Circle's fee at most, and the least that arrives. null when under a cent would arrive. */
export function quoteFor(units: bigint, feeBps: number): { maxFee: bigint; least: bigint } | null {
  const maxFee = maxFeeFor(units, feeBps);
  const least = units - maxFee;
  return least >= 10_000n ? { maxFee, least } : null;
}

/** "12.50", with more places only when they are not zeros. */
export function usdcText(units: bigint): string {
  const fraction = (units % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return `${units / 1_000_000n}.${fraction.padEnd(2, "0")}`;
}

/** What to fill into Amount: what arrived, rounded down to cents and kept within the limit. */
export function amountToSend(arrived: bigint): number {
  return Math.min(Number(arrived / 10_000n) / 100, LIMITS.maxUsdc);
}

// ---- the unfinished burn ----------------------------------------------------

export interface BurnRecord {
  burnHash: Hex;
  /** The Stellar wallet it is going to; null if the saved value is unreadable. */
  destination: string | null;
  /** The amount burned, in 6 decimals. */
  amount: string | null;
  /** The Ethereum account and nonce that sent it, to recognise a replacement. */
  from: string | null;
  nonce: number | null;
}

const STORE = "tuladhara.testnet.cctp-burn";
const HASH = /^0x[0-9a-fA-F]{64}$/;

export const isTxHash = (s: string): s is Hex => HASH.test(s);

/**
 * Read a saved record, which anything with access to this browser may have written.
 * Only the hash is required: a damaged field must not strand a burn.
 */
export function parseRecord(text: string | null): BurnRecord | null {
  let v: Record<string, unknown>;
  try {
    v = JSON.parse(text ?? "null") as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!v || typeof v !== "object" || typeof v.burnHash !== "string" || !isTxHash(v.burnHash))
    return null;
  const match = (x: unknown, re: RegExp) => (typeof x === "string" && re.test(x) ? x : null);
  return {
    burnHash: v.burnHash,
    destination: match(v.destination, /^[GC][A-Z2-7]{55}$/),
    amount: match(v.amount, /^[1-9]\d{0,11}$/),
    from: match(v.from, /^0x[0-9a-fA-F]{40}$/),
    nonce: Number.isSafeInteger(v.nonce) && (v.nonce as number) >= 0 ? (v.nonce as number) : null,
  };
}

export function loadRecord(): BurnRecord | null {
  try {
    return parseRecord(localStorage.getItem(STORE));
  } catch {
    return null;
  }
}

export function saveRecord(r: BurnRecord): void {
  try {
    localStorage.setItem(STORE, JSON.stringify(r));
  } catch {
    // The scene still shows the hash; storageWorks() was checked before the burn.
  }
}

/** Forget the record, but only if it is still the one for `burnHash`. */
export function clearRecord(burnHash: string): void {
  if (loadRecord()?.burnHash === burnHash) localStorage.removeItem(STORE);
}

export function storageWorks(): boolean {
  try {
    localStorage.setItem(`${STORE}.probe`, "1");
    localStorage.removeItem(`${STORE}.probe`);
    return true;
  } catch {
    return false;
  }
}

/** Burns the chain has shown will never happen, so a scene still watching one can say so. */
export const deadBurns = new Set<string>();

export function forgetDeadBurn(burnHash: string): void {
  deadBurns.add(burnHash);
  clearRecord(burnHash);
}

// ---- starting a burn --------------------------------------------------------

/** Something the person can act on; its message says whether money moved. */
export class BurnError extends Error {
  constructor(
    message: string,
    /** The wallet may have sent it: offer to take the transaction hash. */
    readonly unsure = false,
  ) {
    super(message);
    this.name = "BurnError";
  }
}

/** Whether the wallet says the person said no (EIP-1193 code 4001). */
export function isRejection(e: unknown): boolean {
  for (let x = e, depth = 0; x && depth < 10; depth++) {
    const at = x as { code?: unknown; name?: unknown; cause?: unknown };
    if (at.code === 4001 || at.name === "UserRejectedRequestError") return true;
    x = at.cause;
  }
  return false;
}

export type BurnStage = "before" | "approve" | "send";

/** What to say when a step before or at the burn fails. */
export function burnFailure(stage: BurnStage, e: unknown): string {
  if (e instanceof BurnError) return e.message;
  if (isRejection(e)) return "You cancelled in your wallet. No USDC moved.";
  if (stage === "send")
    return "Your wallet reported an error, so we cannot tell whether the transfer was sent. Check your wallet's activity before trying again. If it shows a transfer, paste its transaction hash below.";
  if (stage === "approve")
    return "The approval did not finish. No USDC moved. Check your wallet, then try again.";
  return "That did not work. No USDC moved. Check your wallet and connection, then try again.";
}

let burning = false;

/** One burn at a time, across every mount of the scene. The check is synchronous. */
export async function oneBurn<T>(fn: () => Promise<T>): Promise<T | null> {
  if (burning) return null;
  burning = true;
  try {
    return await fn();
  } finally {
    burning = false;
  }
}

// ---- after the burn ---------------------------------------------------------

export type RouteAnswer =
  | { kind: "done"; recipient: string; arrived: bigint; mintHash: string | null }
  | { kind: "wait"; note?: string; delayMs?: number }
  | { kind: "stopped"; message: string };

/** What an answer from /api/chain/cctp means for a burn that has been sent. */
export function readAnswer(status: number, body: unknown, retryAfter: string | null): RouteAnswer {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const error = typeof b.error === "string" ? b.error : undefined;
  if (status === 200) {
    const { recipient, arrived, mintHash } = b;
    if (
      b.status === "done" &&
      typeof recipient === "string" &&
      typeof arrived === "string" &&
      /^\d{1,12}$/.test(arrived)
    )
      return {
        kind: "done",
        recipient,
        arrived: BigInt(arrived),
        mintHash:
          typeof mintHash === "string" && /^[0-9a-f]{64}$/i.test(mintHash) ? mintHash : null,
      };
    return { kind: "wait" };
  }
  const note = error ? { note: error } : {};
  if (status === 429)
    return { kind: "wait", ...note, delayMs: Math.max(Number(retryAfter) || 0, 30) * 1000 };
  if (status >= 500) return { kind: "wait", ...note };
  return { kind: "stopped", message: error ?? "This transfer could not be delivered." };
}

/**
 * How long to wait before asking again, `elapsedMs` in; null to stop asking on our
 * own. Every call counts towards the limits all operator routes share.
 */
export function pollDelayMs(elapsedMs: number): number | null {
  if (elapsedMs < 3 * 60_000) return 10_000;
  return elapsedMs < 20 * 60_000 ? 30_000 : null;
}

export async function askRoute(burnHash: string): Promise<RouteAnswer> {
  try {
    const res = await fetch("/api/chain/cctp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ burnHash }),
    });
    const body: unknown = await res.json().catch(() => null);
    return readAnswer(res.status, body, res.headers.get("retry-after"));
  } catch {
    return { kind: "wait", note: "We could not reach the server. Trying again." };
  }
}

// ---- replacements -----------------------------------------------------------

export interface TxFacts {
  from: string;
  to: string | null;
  nonce: number;
  mined: boolean;
  /** Set when it is a burn to Stellar through this app's route. */
  burn: { amount: bigint; recipient: string } | null;
}

/**
 * What a transaction hash the person pasted means for their saved burn: the same
 * burn sent again, proof that it was cancelled, or neither.
 */
export function replacementOf(
  record: BurnRecord,
  tx: TxFacts,
  tokenMessenger: string,
): "burn" | "cancelled" | "unrelated" {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  if (record.from && !same(record.from, tx.from)) return "unrelated";
  if (record.nonce !== null && tx.nonce !== record.nonce) return "unrelated";
  if (
    tx.burn &&
    (!record.amount || tx.burn.amount === BigInt(record.amount)) &&
    (!record.destination || tx.burn.recipient === record.destination)
  )
    return "burn";
  // The same account and nonce, mined, and not a call to the messenger: the
  // burn can never happen now.
  if (record.from && record.nonce !== null && tx.mined && !same(tx.to ?? "", tokenMessenger))
    return "cancelled";
  return "unrelated";
}

// ---- following a sent burn ----------------------------------------------------

export interface FollowIo {
  ask(burnHash: string): Promise<RouteAnswer>;
  check(burnHash: Hex): Promise<"mined" | "failed" | "pending" | "missing" | "unreachable">;
  sleep(ms: number): Promise<void>;
  now(): number;
}

export type FollowEvent =
  /** The burn was sent again under another hash: follow that one. */
  | { kind: "moved"; record: BurnRecord }
  | { kind: "waiting"; note: string | null; missing: boolean }
  /** The chain has shown the burn will never happen. */
  | { kind: "dead" }
  | { kind: "stopped"; message: string }
  | { kind: "done"; record: BurnRecord; arrived: bigint; mintHash: string | null };

/**
 * Ask the route about `record` until it is delivered, checking on Sepolia that the
 * burn is still going to happen. One request at a time. The record is forgotten
 * only when delivery is confirmed, or the burn is shown not to have happened.
 */
export async function follow(
  record: BurnRecord,
  io: FollowIo,
  emit: (e: FollowEvent) => void,
  live: () => boolean,
): Promise<void> {
  const started = io.now();
  let mined = false;
  let misses = 0;
  while (live()) {
    const current = loadRecord() ?? record;
    if (deadBurns.has(current.burnHash)) return emit({ kind: "dead" });
    if (current.burnHash !== record.burnHash) return emit({ kind: "moved", record: current });

    const answer = await io.ask(current.burnHash);
    if (!live()) return;
    if (answer.kind === "done") {
      if (current.destination && answer.recipient !== current.destination)
        return emit({
          kind: "stopped",
          message:
            "That transaction paid a different Stellar wallet, so this transfer is still saved.",
        });
      clearRecord(current.burnHash);
      const { arrived, mintHash } = answer;
      const paid = { ...current, destination: answer.recipient };
      return emit({ kind: "done", record: paid, arrived, mintHash });
    }
    if (answer.kind === "stopped") return emit(answer);

    if (!mined) {
      const state = await io.check(current.burnHash);
      if (!live()) return;
      if (state === "failed") {
        forgetDeadBurn(current.burnHash);
        return emit({ kind: "dead" });
      }
      mined = state === "mined";
      // Twice in a row, so a lagging node does not look like a dropped transaction.
      misses = state === "missing" ? misses + 1 : 0;
    }
    emit({ kind: "waiting", note: answer.note ?? null, missing: misses >= 2 });

    const delay = answer.delayMs ?? pollDelayMs(io.now() - started);
    if (delay === null)
      return emit({ kind: "stopped", message: "This is taking much longer than usual." });
    await io.sleep(delay);
  }
}
