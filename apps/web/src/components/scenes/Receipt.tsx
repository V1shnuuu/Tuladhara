"use client";

import { motion, useMotionValue, useReducedMotion, useSpring, useTransform } from "motion/react";
import { useState } from "react";
import { accountUrl, DEPLOYMENT, txUrl } from "@/lib/chain";
import { CONTRACTS, NETWORK } from "@/lib/config";
import { formatDate, formatPercent, formatThb, formatUsdc, shortId } from "@/lib/format";
import type { ReceiptView } from "@/lib/journey";
import { refundOf } from "@/lib/rate";
import type { Journey } from "../Experience";
import { ProofPanel } from "../ProofPanel";
import { SpreadMeter } from "../SpreadMeter";
import { Button, SplitHeadline } from "../ui";

const STAMPS = {
  Recipient: { lines: ["CONFIRMED", "BY FAMILY"], tone: "accent" },
  Optimistic: { lines: ["CONFIRMED", "AUTOMATICALLY"], tone: "info" },
  Arbiter: { lines: ["DECIDED BY", "REVIEWER"], tone: "caution" },
  Refunded: { lines: ["REFUNDED", "LESS FEE"], tone: "neutral" },
} as const;

function Stamp({ kind }: { kind: keyof typeof STAMPS }) {
  const s = STAMPS[kind];
  return (
    <motion.svg
      className={`stamp stamp--${s.tone}`}
      width="132"
      height="132"
      viewBox="0 0 120 120"
      role="img"
      aria-label={s.lines.join(" ").toLowerCase()}
      initial={{ scale: 2.4, opacity: 0, rotate: -30 }}
      animate={{ scale: 1, opacity: 1, rotate: -10 }}
      transition={{ type: "spring", stiffness: 260, damping: 16, delay: 0.7 }}
    >
      <circle cx="60" cy="60" r="54" fill="none" strokeWidth="2.5" />
      <circle cx="60" cy="60" r="46" fill="none" strokeWidth="1" strokeDasharray="2 3" />
      <text x="60" y="56" textAnchor="middle">
        {s.lines[0]}
      </text>
      <text x="60" y="70" textAnchor="middle">
        {s.lines[1]}
      </text>
    </motion.svg>
  );
}

export function ReceiptScene({ j }: { j: Journey }) {
  const r = j.receipt;
  const reduce = useReducedMotion();
  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const rx = useSpring(useTransform(my, [-0.5, 0.5], [6, -6]), { stiffness: 150, damping: 20 });
  const ry = useSpring(useTransform(mx, [-0.5, 0.5], [-8, 8]), { stiffness: 150, damping: 20 });
  const [copied, setCopied] = useState(false);
  if (!r) return null;
  const kind = r.refunded ? "Refunded" : (r.basis ?? "Recipient");

  const copy = async () => {
    await navigator.clipboard.writeText(summary(r));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <section className="panel-scene" aria-labelledby="receipt-title">
      <div className="scene-head">
        <span className="eyebrow">Receipt {r.id}</span>
        <SplitHeadline
          as="h1"
          id="receipt-title"
          className="h1"
          text={
            r.refunded
              ? "Your money came back."
              : r.simulated || r.unverified
                ? "Here is the record of this payment."
                : "Here is what really arrived."
          }
        />
      </div>

      <div className="receipt-stage">
        <motion.article
          className="receipt"
          style={reduce ? {} : { rotateX: rx, rotateY: ry, transformPerspective: 1200 }}
          onPointerMove={(e) => {
            const b = e.currentTarget.getBoundingClientRect();
            mx.set((e.clientX - b.left) / b.width - 0.5);
            my.set((e.clientY - b.top) / b.height - 0.5);
          }}
          onPointerLeave={() => (mx.set(0), my.set(0))}
          initial={reduce ? { opacity: 0 } : { clipPath: "inset(0 0 100% 0)", y: -30 }}
          animate={reduce ? { opacity: 1 } : { clipPath: "inset(0 0 0% 0)", y: 0 }}
          transition={reduce ? { duration: 0.2 } : { duration: 1.1, ease: [0.65, 0, 0.35, 1] }}
        >
          <header className="receipt__head">
            <span className="receipt__brand">Tuladhara receipt</span>
            <span className="tabular muted">{formatDate(r.closedAt)}</span>
          </header>
          <p className="receipt__kicker">
            {r.refunded ? "Returned to you" : `${r.recipient.holderName ?? "Your family"} received`}
          </p>
          <p className="receipt__amount tabular">
            {r.refunded ? formatUsdc(refundOf(r.usdc).net) : formatThb(r.deliveredMinor ?? 0n)}
          </p>
          <Stamp kind={kind} />
          <div className="receipt__rows">
            <Line k="You sent" v={formatUsdc(r.usdc)} />
            <Line k="Market at send" v={formatThb(r.marketMinor)} />
            <Line
              k="Offer"
              v={`${formatThb(r.quotedMinor)} · ${formatPercent(r.spreadOpenBps)} under`}
            />
            <Line k="Guaranteed at least" v={formatThb(r.floorMinor)} />
            {r.refunded ? (
              <Line k="Escrow fee (0.3%)" v={formatUsdc(refundOf(r.usdc).fee)} />
            ) : null}
            {r.paidMinor !== null && !r.refunded ? (
              <Line k="Paid out" v={formatThb(r.paidMinor)} />
            ) : null}
            {r.deliveredMinor !== null ? (
              <Line k="Arrived" v={formatThb(r.deliveredMinor)} />
            ) : null}
            {r.spreadPaidBps !== null ? (
              <Line
                k={
                  r.simulated
                    ? "Quoted spread (payout simulated)"
                    : r.unverified
                      ? "Spread (payout not verified)"
                      : "Real spread"
                }
                v={formatPercent(r.spreadPaidBps)}
                strong
              />
            ) : null}
            {r.compensationUsdc !== null ? (
              <Line k="Returned for the gap" v={formatUsdc(r.compensationUsdc)} strong />
            ) : null}
          </div>
          <footer className="receipt__foot">
            <span>
              {r.recipient.last4 ? `PromptPay ••${r.recipient.last4}` : null}
              {r.chain ? (
                <>
                  {r.recipient.last4 ? " · " : "Recipient "}
                  <a
                    className="link"
                    href={accountUrl(r.chain.recipient)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {shortId(r.chain.recipient)}
                  </a>
                </>
              ) : null}
            </span>
            <span>
              Basis:{" "}
              {kind === "Recipient"
                ? "family confirmed"
                : kind === "Optimistic"
                  ? "no reply in the window"
                  : kind === "Arbiter"
                    ? "reviewer"
                    : "refund"}
            </span>
          </footer>
        </motion.article>

        {r.chain ? (
          <p className="footnote receipt__chain">
            {r.refunded && r.paidMinor !== null ? (
              // A refunded dispute: the contract writes no receipt for a refund.
              `Payment ${r.chain.id} on ${NETWORK.name}. A refund writes no receipt to the receipts contract.`
            ) : (
              <>
                Recorded on {NETWORK.name} as receipt {r.chain.id} in the{" "}
                <a
                  className="link"
                  href={`${NETWORK.explorer}/contract/${CONTRACTS.receipts}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  receipts contract
                </a>
                .
              </>
            )}
            {(r.chain.txs.Finalized ?? r.chain.txs.Refunded ?? r.chain.txs.Resolved) ? (
              <>
                {" "}
                <a
                  className="link"
                  href={txUrl(
                    (r.chain.txs.Finalized ?? r.chain.txs.Refunded ?? r.chain.txs.Resolved)!,
                  )}
                  target="_blank"
                  rel="noreferrer"
                >
                  Closing transaction
                </a>
                .
              </>
            ) : null}
          </p>
        ) : (
          <p className="footnote receipt__chain">Preview receipt: kept in this browser only.</p>
        )}

        {r.simulated && r.deliveredMinor !== null ? (
          <p className="footnote receipt__chain">
            The baht payout was simulated, so no money moved in Thailand. The spread above is the
            quoted spread, not a measured one, and this receipt is left out of the Spread Board
            average.
          </p>
        ) : null}

        {r.unverified && r.deliveredMinor !== null ? (
          <p className="footnote receipt__chain">
            The payout is not verified: its order id is not one this app can confirm, and no payout
            partner is connected. The spread above is not a confirmed measurement, and this receipt
            is left out of the Spread Board average.
          </p>
        ) : null}

        {r.settledTx ? (
          <p className="footnote receipt__chain">
            The USDC leg was sent on the Stellar testnet by a Fystack MPC wallet (two of three nodes
            signed).{" "}
            <a href={txUrl(r.settledTx)} target="_blank" rel="noreferrer">
              See that transaction
            </a>
            .
          </p>
        ) : null}

        {r.deliveredMinor !== null && r.spreadPaidBps !== null ? (
          <SpreadMeter
            title={
              r.simulated
                ? "The quoted spread (payout simulated)"
                : r.unverified
                  ? "The spread (payout not verified)"
                  : "The real spread"
            }
            marketMinor={r.marketMinor}
            quotedMinor={r.deliveredMinor}
            spreadBps={r.spreadPaidBps}
            limitBps={r.limitBps}
            minimumMinor={r.minimumMinor}
            quoteLabel="Arrived"
            verdict={r.deliveredMinor >= r.floorMinor ? "within" : "beyond"}
          />
        ) : null}

        {/* Only a receipt the receipts contract holds: a basis, and no preview or refund. */}
        {DEPLOYMENT.receiptProof && r.chain && r.basis && !r.refunded ? (
          <ProofPanel key={r.chain.id} id={r.chain.id} canSend={j.chainEnabled} />
        ) : null}
      </div>

      <div className="scene-actions no-print">
        <Button variant="secondary" icon={copied ? "check" : "copy"} onClick={() => void copy()}>
          {copied ? "Copied" : "Copy summary"}
        </Button>
        <Button variant="secondary" icon="print" onClick={() => window.print()}>
          Print or save as PDF
        </Button>
        <Button variant="secondary" icon="chart" onClick={() => j.go("board")}>
          Spread Board
        </Button>
        <Button size="lg" icon="arrowRight" onClick={j.sendAgain}>
          Send again
        </Button>
      </div>
    </section>
  );
}

function Line({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <div className={`receipt__line ${strong ? "is-strong" : ""}`}>
      <span>{k}</span>
      <span className="receipt__dots" aria-hidden="true" />
      <span className="tabular">{v}</span>
    </div>
  );
}

function summary(r: ReceiptView): string {
  return [
    `Tuladhara receipt ${r.id}`,
    `Sent ${formatUsdc(r.usdc)}; market ${formatThb(r.marketMinor)}; offer ${formatThb(r.quotedMinor)} (${formatPercent(r.spreadOpenBps)} under)`,
    r.deliveredMinor !== null
      ? `Arrived ${formatThb(r.deliveredMinor)}; ${r.simulated ? "quoted spread (payout simulated)" : r.unverified ? "spread (payout not verified)" : "real spread"} ${formatPercent(r.spreadPaidBps ?? 0)}`
      : `Refunded ${formatUsdc(refundOf(r.usdc).net)}, less the ${formatUsdc(refundOf(r.usdc).fee)} (0.3%) escrow fee`,
  ].join("\n");
}
