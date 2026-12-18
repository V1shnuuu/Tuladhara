"use client";

import { txUrl } from "@/lib/chain";
import { motion } from "motion/react";
import { useState } from "react";
import { CORRIDOR, NETWORK } from "@/lib/config";
import { formatDate, formatPercent, formatUsdc } from "@/lib/format";
import { spreadStats } from "@/lib/journey";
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
  const stats = spreadStats(j.receipts);
  const maxBps = Math.max(100, ...shown.map((r) => Math.abs(r.spreadPaidBps ?? 0)));

  return (
    <section className="panel-scene panel-scene--wide" aria-labelledby="board-title">
      <div className="scene-head">
        <span className="eyebrow">Public receipts</span>
        <SplitHeadline as="h1" id="board-title" className="h1" text="The Spread Board" />
        <p className="lede">
          Every confirmed payment leaves a receipt with its spread: what arrived, measured against
          the market rate at send. A receipt is marked simulated when the baht payout was not made
          by the payout partner; its spread is then the quoted spread, so it is left out of the
          average. A receipt whose payout order id cannot be verified is marked not verified and is
          left out too.
        </p>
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
              <span className="stat__value tabular">
                {stats.averageBps === null ? "—" : formatPercent(stats.averageBps)}
              </span>
              <span className="stat__label">average measured spread, by volume</span>
            </div>
            <div className="stat">
              <span className="stat__value tabular">{settled.length}</span>
              <span className="stat__label">receipts</span>
            </div>
            <div className="stat">
              <span className="stat__value tabular">{stats.volume.toFixed(2)}</span>
              <span className="stat__label">USDC sent, measured</span>
            </div>
          </div>
          {stats.simulated > 0 ? (
            <p className="alert alert--info">
              <Icon name="info" /> {stats.simulated} of {settled.length} receipts used a simulated
              payout. They are listed below but not counted in the average.
            </p>
          ) : null}
          {stats.unverified > 0 ? (
            <p className="alert alert--info">
              <Icon name="info" /> {stats.unverified} of {settled.length} receipts have a payout
              that is not verified. They are listed below but not counted in the average.
            </p>
          ) : null}
          {stats.measured > 0 && stats.measured < 20 ? (
            <p className="alert alert--info">
              <Icon name="info" /> Small sample: fewer than 20 receipts, so the average can move a
              lot.
            </p>
          ) : null}
        </div>

        <div className="card board-chart">
          <div className="board-chart__head">
            <h2 className="h3">Spread per payment</h2>
            <div className="segmented" role="radiogroup" aria-label="How many receipts">
              {WINDOWS.map(([n, label]) => (
                <button
                  key={label}
                  type="button"
                  role="radio"
                  aria-checked={win === n}
                  className={win === n ? "is-on" : ""}
                  onClick={() => setWin(n)}
                >
                  {win === n ? (
                    <motion.span layoutId="seg-board" className="segmented__pill" />
                  ) : null}
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>
          {shown.length === 0 ? (
            <div className="empty">
              <Icon name="receipt" size={32} />
              <p>
                <strong>No public receipts yet.</strong> The first confirmed payment will set the
                average spread here.
              </p>
              <Button icon="arrowRight" onClick={() => j.go("recipient")}>
                Make the first one
              </Button>
            </div>
          ) : (
            <>
              <div
                className="bars"
                role="img"
                aria-label={`Spreads: ${shown.map((r) => `${formatPercent(r.spreadPaidBps ?? 0)}${r.simulated ? " (simulated payout)" : r.unverified ? " (payout not verified)" : ""}`).join(", ")}`}
              >
                {[...shown].reverse().map((r, i) => (
                  <motion.span
                    key={r.id}
                    className={`bars__bar ${(r.spreadPaidBps ?? 0) > r.spreadOpenBps ? "is-worse" : ""} ${r.simulated || r.unverified ? "is-simulated" : ""}`}
                    initial={{ scaleY: 0 }}
                    animate={{ scaleY: Math.max(0.04, Math.abs(r.spreadPaidBps ?? 0) / maxBps) }}
                    transition={{ duration: 0.8, ease: EASE, delay: i * 0.05 }}
                    title={`${formatPercent(r.spreadPaidBps ?? 0)}${r.simulated ? " (simulated payout)" : r.unverified ? " (payout not verified)" : ""}`}
                  />
                ))}
              </div>
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">Receipt</th>
                    <th scope="col">Sent</th>
                    <th scope="col">Spread</th>
                    <th scope="col">Basis</th>
                    <th scope="col">Closed</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <button
                          type="button"
                          className="link tabular"
                          onClick={() => j.openReceipt(r.id)}
                        >
                          {r.id}
                        </button>
                      </td>
                      <td className="tabular">{formatUsdc(r.usdc)}</td>
                      <td className="tabular">
                        {formatPercent(r.spreadPaidBps ?? 0)}
                        {r.simulated ? <span className="muted"> · simulated</span> : null}
                        {r.unverified ? <span className="muted"> · not verified</span> : null}
                        {r.settledTx ? (
                          <>
                            {" · "}
                            <a href={txUrl(r.settledTx)} target="_blank" rel="noreferrer">
                              USDC via Fystack MPC
                            </a>
                          </>
                        ) : null}
                      </td>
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
        Receipts marked # are read from the deployed receipts contract on {NETWORK.name}; anyone can
        verify them. Preview receipts from this browser session are listed too, and never leave it.
      </p>
    </section>
  );
}
