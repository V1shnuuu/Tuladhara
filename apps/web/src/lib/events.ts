import { rpc, scValToNative } from "@stellar/stellar-sdk";
import { TESTNET } from "./chain";
import { CONTRACTS } from "./config";

// Live activity: the remittance contract's own events, read from Soroban RPC.
// Each state transition publishes one event, topics [name, id], data the
// ledger time, so this needs no indexer and no database (ADR-008).

export const EVENT_KINDS = [
  "opened",
  "escrow_ready",
  "funded",
  "paid",
  "delivered",
  "disputed",
  "finalized",
  "resolved",
  "refunded",
] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export interface ChainEvent {
  /** RPC event id: unique, and ordered like the ledger. */
  key: string;
  kind: EventKind;
  /** The remittance id. */
  id: string;
  /** Ledger close time, unix seconds. */
  at: number;
  ledger: number;
  tx: string;
}

/** One RPC event as a ChainEvent, or null if it is not a transition event. */
export function toChainEvent(
  e: Pick<rpc.Api.EventResponse, "id" | "topic" | "value" | "ledger" | "txHash">,
): ChainEvent | null {
  try {
    const [name, id] = e.topic.map((t) => scValToNative(t) as unknown);
    if (!EVENT_KINDS.includes(name as EventKind) || typeof id !== "bigint") return null;
    const at = scValToNative(e.value) as unknown;
    return {
      key: e.id,
      kind: name as EventKind,
      id: id.toString(),
      at: Number(at),
      ledger: e.ledger,
      tx: e.txHash,
    };
  } catch {
    return null;
  }
}

/** The ledger a getEvents cursor points at: its first part is a TOID, ledger in the high 32 bits. */
export function cursorLedger(cursor: string): number {
  const toid = /^(\d+)/.exec(cursor)?.[1];
  return toid ? Number(BigInt(toid) >> 32n) : 0;
}

/** About a day of ledgers (5 s each), searched on a cold start. */
const WINDOW_LEDGERS = 17_280;
const PAGE = 200;
const KEEP = 60;

let cache: { events: ChainEvent[]; cursor: string | null; at: number } = {
  events: [],
  cursor: null,
  at: 0,
};
let inflight: Promise<ChainEvent[]> | null = null;

async function refresh(): Promise<ChainEvent[]> {
  const server = new rpc.Server(TESTNET.rpcUrl);
  const filters: rpc.Api.EventFilter[] = [
    { type: "contract", contractIds: [CONTRACTS.remittance] },
  ];
  let request: rpc.Api.GetEventsRequest;
  if (cache.cursor) request = { filters, cursor: cache.cursor, limit: PAGE };
  else {
    const health = await server.getHealth();
    request = {
      filters,
      startLedger: Math.max(health.oldestLedger + 1, health.latestLedger - WINDOW_LEDGERS),
      limit: PAGE,
    };
  }
  for (let page = 0; page < 20; page++) {
    const res = await server.getEvents(request);
    const seen = new Set(cache.events.map((e) => e.key));
    const fresh = res.events
      .map(toChainEvent)
      .filter((e): e is ChainEvent => e !== null && !seen.has(e.key));
    // The cursor moves only with the events it passed, so a later page that throws loses nothing.
    cache = {
      ...cache,
      cursor: res.cursor,
      events: [...fresh.reverse(), ...cache.events].slice(0, KEEP),
    };
    // RPC scans a bounded range of ledgers per request, so a short page does
    // not mean the end: keep going until the cursor reaches the latest ledger.
    if (cursorLedger(res.cursor) >= res.latestLedger) break;
    request = { filters, cursor: res.cursor, limit: PAGE };
  }
  cache = { ...cache, at: Date.now() };
  return cache.events;
}

/** The newest transition events, newest first. Shared by all callers for 3 s. */
export function recentEvents(): Promise<ChainEvent[]> {
  if (Date.now() - cache.at < 3_000) return Promise.resolve(cache.events);
  inflight ??= refresh().finally(() => {
    inflight = null;
  });
  return inflight;
}
