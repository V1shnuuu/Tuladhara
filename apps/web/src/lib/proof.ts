// The page's side of "Prove it on Ethereum". The reads and the one POST are passed in, so tests run
// without any of them. The page reads Sepolia and Axelarscan itself: what it shows as proven is what
// Ethereum holds, not what this app's server says.

import type { Delivery, ProofRecord } from "@tuladhara/sdk";
import { formatDate, formatPercent, formatThb, formatUsdc } from "./format";
import type { Held } from "./proofRead";
import type { ProveAnswer } from "./proveSend";

export const DELIVERY_LIMIT_MS = 5 * 60_000;
const POLL_MS = 5_000;

export interface ProofRow {
  label: string;
  /** As read from Sepolia. */
  ethereum: string;
  stellar: string;
  same: boolean;
}

export interface ProofLinks {
  stellar?: string;
  axelar?: string;
  sepolia?: string;
}

export type ProofState =
  | { kind: "checking" }
  | { kind: "unproven"; note: string | null }
  | { kind: "working"; stage: string; links: ProofLinks }
  | {
      kind: "proven";
      rows: ProofRow[];
      /** What Ethereum says stands behind the payout. */
      payout: "simulated" | "unverified" | "measured";
      links: ProofLinks;
    }
  | { kind: "failed"; message: string; links: ProofLinks };

export interface ProofIo {
  stellar(): Promise<ProofRecord>;
  ethereum(): Promise<Held | null>;
  send(): Promise<ProveAnswer>;
  delivery(hash: string): Promise<Delivery | undefined>;
  /** The delivery that proved this receipt earlier, when Axelarscan still lists it. */
  history(): Promise<Delivery | undefined>;
  sleep(ms: number): Promise<void>;
  now(): number;
}

const BASIS = ["Family confirmed", "No reply in the window", "Reviewer decided"];

function text(word: string): string {
  const bytes = Uint8Array.from(word.slice(2).match(/../g) ?? [], (h) => parseInt(h, 16));
  return new TextDecoder().decode(bytes).replace(/\0+$/, "") || "none";
}

const baht = (v: bigint) => formatThb(v);
const percent = (v: bigint) => formatPercent(Number(v));

const FIELDS: {
  [K in keyof ProofRecord]: [label: string, show: (v: ProofRecord[K]) => string];
} = {
  id: ["Receipt number", (v) => v.toString()],
  usdcAmount: ["Sent", (v) => formatUsdc(Number(v) / 1e7)],
  marketLocalMinor: ["Market at send", baht],
  quotedLocalMinor: ["Offer", baht],
  paidLocalMinor: ["Paid out", baht],
  deliveredLocalMinor: ["Arrived", baht],
  spreadOpenBps: ["Spread of the offer", percent],
  spreadPaidBps: ["Spread at payout", percent],
  basis: ["Closed because", (v) => BASIS[v] ?? `unknown (${v})`],
  finalizedAt: ["Closed at", (v) => formatDate(Number(v) * 1000)],
  currency: ["Currency", text],
  payoutOrderId: ["Payout reference", text],
};

/** Every field, compared exactly. Hex is compared without regard to case. */
export function compareProof(stellar: ProofRecord, ethereum: ProofRecord): ProofRow[] {
  return (Object.keys(FIELDS) as (keyof ProofRecord)[]).map((key) => {
    const [label, show] = FIELDS[key] as [string, (v: unknown) => string];
    return {
      label,
      ethereum: show(ethereum[key]),
      stellar: show(stellar[key]),
      same: String(ethereum[key]).toLowerCase() === String(stellar[key]).toLowerCase(),
    };
  });
}

type Proven = Extract<ProofState, { kind: "proven" }>;

async function proven(io: ProofIo, held: Held, links: ProofLinks): Promise<Proven> {
  return {
    kind: "proven",
    rows: compareProof(await io.stellar(), held.record),
    payout: held.unverified ? "unverified" : held.simulated ? "simulated" : "measured",
    links,
  };
}

/** One look at Sepolia, for a receipt just opened. */
export async function lookUp(io: ProofIo): Promise<ProofState> {
  try {
    const held = await io.ethereum();
    return held ? await proven(io, held, {}) : { kind: "unproven", note: null };
  } catch {
    return { kind: "unproven", note: "Could not check Ethereum just now." };
  }
}

/** Links for a receipt that was proven before this page opened it. */
export async function earlierLinks(io: ProofIo, links: (hash: string) => ProofLinks) {
  const found = await io.history().catch(() => undefined);
  const hash = found?.call?.transactionHash;
  if (!hash) return null;
  return { ...links(hash), ...sepoliaLink(found) };
}

function sepoliaLink(d: Delivery | undefined): ProofLinks {
  const hash = d?.executed?.transactionHash;
  return hash ? { sepolia: `https://sepolia.etherscan.io/tx/${hash}` } : {};
}

/** Where Axelar has got to, in plain words. */
export function stage(status: string | undefined): string {
  switch (status) {
    case undefined:
      return "Waiting for Axelar to pick up the message";
    case "called":
    case "confirming":
      return "Axelar is checking the message";
    case "confirmed":
    case "approving":
      return "Axelar agreed; passing it to Ethereum";
    case "approved":
    case "executing":
      return "Approved on Ethereum; being stored";
    case "executed":
      return "Stored; reading it back from Ethereum";
    default:
      return "Axelar is working on it";
  }
}

/** Axelarscan can list the Sepolia transaction a little after Ethereum holds the receipt. */
async function addExecution(
  io: ProofIo,
  hash: string,
  state: Proven,
  links: (hash: string) => ProofLinks,
  show: (s: ProofState) => void,
  current: () => boolean,
): Promise<void> {
  for (let attempt = 0; attempt < 6 && current(); attempt++) {
    const delivery = await io.delivery(hash).catch(() => undefined);
    if (delivery?.executed)
      return show({ ...state, links: { ...links(hash), ...sepoliaLink(delivery) } });
    await io.sleep(POLL_MS);
  }
}

/** Ask for the proof to be sent, then follow it until Ethereum holds the receipt. */
export async function prove(
  io: ProofIo,
  links: (hash: string) => ProofLinks,
  show: (s: ProofState) => void,
  /** False once the receipt has been left: then nothing more is read. */
  current: () => boolean,
): Promise<void> {
  show({ kind: "working", stage: "Asking for the proof to be sent", links: {} });
  let shown: ProofLinks = {};
  try {
    const answer = await io.send();
    const hash = answer.status === "sent" ? answer.hash : undefined;
    const deadline = io.now() + DELIVERY_LIMIT_MS;
    while (current()) {
      const delivery = hash ? await io.delivery(hash).catch(() => undefined) : undefined;
      // A link to a transaction only once it is known to exist.
      if (hash && answer.status === "sent" && (answer.confirmed || delivery))
        shown = { ...links(hash), ...sepoliaLink(delivery) };
      const held = await io.ethereum().catch(() => null);
      if (held) {
        const state = await proven(io, held, shown);
        show(state);
        if (hash && !shown.sepolia) await addExecution(io, hash, state, links, show, current);
        return;
      }
      if (delivery?.status === "error")
        return show({
          kind: "failed",
          message:
            "Axelar could not deliver the message. A new attempt is possible; if this one was already a second attempt, wait ten minutes.",
          links: shown,
        });
      if (io.now() >= deadline)
        return show({
          kind: "failed",
          message:
            "It has not arrived after five minutes. It may still arrive; you can try again in a few minutes.",
          links: shown,
        });
      show({
        kind: "working",
        stage: hash ? stage(delivery?.status) : "Reading it back from Ethereum",
        links: shown,
      });
      await io.sleep(POLL_MS);
    }
  } catch (e) {
    show({
      kind: "failed",
      message: e instanceof Error ? e.message : "Something went wrong.",
      links: shown,
    });
  }
}
