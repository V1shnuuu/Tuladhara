"use client";

import { AnimatePresence, motion } from "motion/react";
import type { ChainEvent, EventKind } from "@/lib/events";
import { NETWORK } from "@/lib/config";
import { ago } from "@/lib/format";
import { EASE, Icon } from "./ui";

const LABEL: Record<EventKind, string> = {
  opened: "Payment opened, rate checked",
  escrow_ready: "Escrow deployed",
  funded: "USDC locked in escrow",
  paid: "Payout made, rate checked again",
  delivered: "Family confirmed",
  disputed: "Family reported a shortfall",
  finalized: "Escrow released, receipt written",
  resolved: "Reviewer split the escrow",
  refunded: "Unpaid, USDC returned",
};

const TONE: Partial<Record<EventKind, string>> = {
  disputed: "is-caution",
  refunded: "is-caution",
  finalized: "is-done",
  resolved: "is-done",
};

/** The remittance contract's state transitions as they land on chain. */
export function LiveFeed({
  events,
  live,
  now,
}: {
  events: ChainEvent[];
  live: boolean;
  now: number;
}) {
  const shown = events.slice(0, 12);
  return (
    <div className="card feed">
      <div className="feed__head">
        <h2 className="h3">
          <span className={`live-dot ${live ? "" : "is-idle"}`} aria-hidden="true" /> Live on{" "}
          {NETWORK.name}
        </h2>
        <span className="muted small">
          {live ? "Contract events, every 5 s" : "Waiting for Soroban RPC"}
        </span>
      </div>
      {shown.length === 0 ? (
        <p className="muted small">
          {live ? "No payments in the last day." : "Reading the contract's events…"}
        </p>
      ) : (
        <ol className="feed__list" aria-label="Latest contract events">
          <AnimatePresence initial={false}>
            {shown.map((e) => (
              <motion.li
                key={e.key}
                layout
                className={`feed__item ${TONE[e.kind] ?? ""}`}
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.4, ease: EASE }}
              >
                <span className="feed__id tabular">#{e.id}</span>
                <span className="feed__what">{LABEL[e.kind]}</span>
                <span className="feed__when muted tabular">{ago(now / 1000 - e.at)}</span>
                <a
                  className="feed__tx link"
                  href={`${NETWORK.explorer}/tx/${e.tx}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  <span className="sr-only">
                    View the transaction for payment {e.id}: {LABEL[e.kind]}, on Stellar Expert
                  </span>
                  <Icon name="external" size={14} />
                </a>
              </motion.li>
            ))}
          </AnimatePresence>
        </ol>
      )}
    </div>
  );
}
