"use client";

import { axelarscanLink, findDelivery, findExecutedProof, proofRecord } from "@tuladhara/sdk";
import { useEffect, useMemo, useRef, useState } from "react";
import { DEPLOYMENT, tuladhara, txUrl } from "@/lib/chain";
import { earlierLinks, lookUp, prove, type ProofIo, type ProofState } from "@/lib/proof";
import type { ProveAnswer } from "@/lib/proveSend";
import { Button } from "./ui";

const links = (hash: string) => ({ stellar: txUrl(hash), axelar: axelarscanLink(hash) });

async function requestProof(id: string): Promise<ProveAnswer> {
  const res = await fetch("/api/chain/prove", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id }),
  });
  const body = (await res.json()) as ProveAnswer & { error?: string };
  if (!res.ok) throw new Error(body.error ?? "The proof could not be sent.");
  return body;
}

function proofIo(id: string, to: { sender: string; proof: string }): ProofIo {
  return {
    stellar: async () => {
      const t = tuladhara();
      const [receipt, payment] = await Promise.all([t.receipt(BigInt(id)), t.get(BigInt(id))]);
      return proofRecord(receipt, payment.gaian_order_id);
    },
    // Loaded only here, so viem stays out of the main bundle.
    ethereum: async () => (await import("@/lib/proofRead")).readProof(to.proof, BigInt(id)),
    send: () => requestProof(id),
    delivery: findDelivery,
    history: () => findExecutedProof(to.sender, BigInt(id)),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: Date.now,
  };
}

const PAYOUT_NOTE = {
  simulated: "Ethereum also records that the baht payout behind this receipt was simulated.",
  unverified:
    "The payout behind this receipt is not verified: nothing on Ethereum or Stellar confirms that baht arrived.",
  measured: null,
} as const;

function headline(state: ProofState): string {
  switch (state.kind) {
    case "checking":
      return "Checking Ethereum…";
    case "unproven":
      return state.note ?? "Ethereum does not hold this receipt yet.";
    case "working":
      return `${state.stage}. This usually takes under a minute or two.`;
    case "proven":
      return state.rows.every((r) => r.same)
        ? "Ethereum holds the same receipt."
        : "Ethereum holds a different receipt. Do not treat it as proof.";
    case "failed":
      return `${state.message} No money of yours was involved: this only copies the record.`;
  }
}

/** "Prove it on Ethereum" for one receipt of the receipts contract. */
export function ProofPanel({ id, canSend }: { id: string; canSend: boolean }) {
  const io = useMemo(() => proofIo(id, DEPLOYMENT.receiptProof!), [id]);
  const [state, setState] = useState<ProofState>({ kind: "checking" });
  const open = useRef(true);
  const busy = useRef(false);

  useEffect(() => {
    open.current = true;
    void (async () => {
      const found = await lookUp(io);
      // A click made while checking has taken over.
      if (!open.current || busy.current) return;
      setState(found);
      if (found.kind !== "proven") return;
      const earlier = await earlierLinks(io, links);
      if (open.current && earlier) setState({ ...found, links: earlier });
    })();
    return () => {
      open.current = false;
    };
  }, [io]);

  const start = () => {
    if (busy.current) return;
    busy.current = true;
    void prove(
      io,
      links,
      (next) => open.current && setState(next),
      () => open.current,
    ).finally(() => (busy.current = false));
  };

  // With testnet off, only an already proven receipt has anything to show.
  if (!canSend && (state.kind === "checking" || state.kind === "unproven")) return null;

  const matches = state.kind === "proven" && state.rows.every((r) => r.same);
  const shown = "links" in state ? state.links : {};
  const working = state.kind === "working";

  return (
    <section className="card proof no-print" aria-labelledby="proof-title">
      <h2 id="proof-title" className="proof__title">
        On Ethereum
      </h2>
      <p className="muted small">
        A copy of this receipt can be stored on Sepolia, Ethereum&rsquo;s test network. A Stellar
        contract reads the record itself, and Axelar, a network that carries messages between
        chains, delivers it. The copy is only as trustworthy as Axelar.
      </p>
      <p
        role="status"
        className={
          state.kind === "proven"
            ? `alert ${matches ? "alert--accent" : "alert--danger"}`
            : state.kind === "failed"
              ? "alert alert--caution"
              : undefined
        }
      >
        {headline(state)}
      </p>
      {state.kind === "proven" ? (
        <>
          {PAYOUT_NOTE[state.payout] ? <p className="small">{PAYOUT_NOTE[state.payout]}</p> : null}
          <table className="table">
            <caption className="sr-only">
              The receipt as read from Sepolia, compared with Stellar
            </caption>
            <thead>
              <tr>
                <th scope="col">Field</th>
                <th scope="col">Read from Ethereum</th>
                <th scope="col">Same as Stellar?</th>
              </tr>
            </thead>
            <tbody>
              {state.rows.map((row) => (
                <tr key={row.label}>
                  <th scope="row">{row.label}</th>
                  <td className="tabular proof__value">{row.ethereum}</td>
                  <td>{row.same ? "Yes" : `No. Stellar has ${row.stellar}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}
      {shown.stellar || shown.sepolia ? (
        <p className="small proof__links">
          {(
            [
              ["Stellar send", shown.stellar],
              ["Axelarscan", shown.axelar],
              ["Sepolia transaction", shown.sepolia],
            ] as const
          ).map(([label, href]) =>
            href ? (
              <a key={label} className="link" href={href} target="_blank" rel="noreferrer">
                {label}
              </a>
            ) : null,
          )}
        </p>
      ) : null}
      {canSend && state.kind !== "proven" && state.kind !== "checking" ? (
        // Kept while working, and not `disabled`, so a keyboard user's focus stays on it.
        <Button variant="secondary" aria-disabled={working} onClick={start}>
          {working ? "Proving…" : state.kind === "failed" ? "Try again" : "Prove it on Ethereum"}
        </Button>
      ) : null}
    </section>
  );
}
