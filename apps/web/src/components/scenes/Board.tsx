"use client";

import { motion } from "motion/react";
import { useState } from "react";
import { CORRIDOR, NETWORK } from "@/lib/config";
import { formatDate, formatPercent, formatUsdc } from "@/lib/format";
import type { Journey } from "../Experience";
import { LiveFeed } from "../LiveFeed";
import { Button, EASE, Icon, SplitHeadline } from "../ui";

const WINDOWS = [
  [12, "Last 12"],
  [50, "Last 50"],
  [Infinity, "All"],
] as const;

const BASIS = { Recipient: "Family", Optimistic: "Auto", Arbiter: "Reviewer" } as const;

export function BoardScene({ j }: { j: Journey }) {
  const [win, setWin] = useState<number>(12);
  const settled = j.receipts.filter((r) => r.spreadPaidBps !== null);
  const shown = settled.slice(0, win);
  const vol = settled.reduce((a, r) => a + r.usdc, 0);
  const weighted = vol ? Math.round(settled.reduce((a, r) => a + r.usdc * (r.spreadPaidBps ?? 0), 0) / vol) : null;
  const maxBps = Math.max(100, ...shown.map((r) => Math.abs(r.spreadPaidBps ?? 0)));

  return (
    <section className="panel-scene panel-scene--wide" aria-labelledby="board-title">
      <div className="scene-head">
        <span className="eyebrow">Public receipts</span>
        <SplitHeadline as="h1" id="board-title" className="h1" text="The Spread Board" />
        <p className="lede">Every confirmed payment leaves a receipt with the real spread: what arrived, measured against the market rate at send.</p>
      </div>

      <div className="board-grid">
        <div className="card corridor">
          <div className="corridor__row is-selected">
            <span className="corridor__flag" aria-hidden="true">
              ฿
            </span>
            <span>
              <strong>USDC → {CORRIDOR.code}</strong>
              <span className="muted"> · {CORRIDOR.country}</span>
            </span>
          </div>
          <div className="corridor__stats">
            <div className="stat">
              <span className="stat__value tabular">{weighted === null ? "—" : formatPercent(weighted)}</span>
              <span className="stat__label">average spread, by volume</span>
            </div>
            <div className="stat">
              <span className="stat__value tabular">{settled.length}</span>
              <span className="stat__label">receipts</span>
            </div>
            <div className="stat">
              <span className="stat__value tabular">{vol.toFixed(2)}</span>
              <span className="stat__label">USDC sent</span>
            </div>
          </div>
          {settled.length > 0 && settled.length < 20 ? (
            <p className="alert alert--info">
              <Icon name="info" /> Small sample: fewer than 20 receipts, so the average can move a lot.
            </p>
          ) : null}
        </div>

        <div className="card board-chart">
          <div className="board-chart__head">
            <h2 className="h3">Real spread per payment</h2>
            <div className="segmented" role="radiogroup" aria-label="How many receipts">
              {WINDOWS.map(([n, label]) => (
                <button key={label} type="button" role="radio" aria-checked={win === n} className={win === n ? "is-on" : ""} onClick={() => setWin(n)}>
                  {win === n ? <motion.span layoutId="seg-board" className="segmented__pill" /> : null}
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>
          {shown.length === 0 ? (
            <div className="empty">
              <Icon name="receipt" size={32} />
              <p>
                <strong>No public receipts yet.</strong> The first confirmed payment will set the average spread here.
              </p>
              <Button icon="arrowRight" onClick={() => j.go("recipient")}>
                Make the first one
              </Button>
            </div>
          ) : (
            <>
              <div className="bars" role="img" aria-label={`Real spreads: ${shown.map((r) => formatPercent(r.spreadPaidBps ?? 0)).join(", ")}`}>
                {[...shown].reverse().map((r, i) => (
                  <motion.span
                    key={r.id}
                    className={`bars__bar ${(r.spreadPaidBps ?? 0) > r.spreadOpenBps ? "is-worse" : ""}`}
                    initial={{ scaleY: 0 }}
                    animate={{ scaleY: Math.max(0.04, Math.abs(r.spreadPaidBps ?? 0) / maxBps) }}
                    transition={{ duration: 0.8, ease: EASE, delay: i * 0.05 }}
                    title={formatPercent(r.spreadPaidBps ?? 0)}
                  />
                ))}
              </div>
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">Receipt</th>
                    <th scope="col">Sent</th>
                    <th scope="col">Real spread</th>
                    <th scope="col">Basis</th>
                    <th scope="col">Closed</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <button type="button" className="link tabular" onClick={() => j.openReceipt(r.id)}>
                          {r.id}
                        </button>
                      </td>
                      <td className="tabular">{formatUsdc(r.usdc)}</td>
                      <td className="tabular">{formatPercent(r.spreadPaidBps ?? 0)}</td>
                      <td>{r.basis ? BASIS[r.basis] : "—"}</td>
                      <td className="tabular">{formatDate(r.closedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </div>
        <LiveFeed events={j.events} live={j.eventsLive} now={j.now} />
      </div>
      <p className="footnote">
        Receipts marked # are read from the deployed receipts contract on {NETWORK.name}; anyone can verify them. Preview receipts from this browser session are listed too, and never leave it.
      </p>
    </section>
  );
}
