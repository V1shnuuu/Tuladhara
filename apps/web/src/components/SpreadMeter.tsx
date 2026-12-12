"use client";

import { motion, useReducedMotion } from "motion/react";
import type { Verdict } from "@/lib/rate";
import { formatPercent, formatThb } from "@/lib/format";
import { AnimatedNumber, EASE } from "./ui";

interface Props {
  title: string;
  marketMinor: bigint;
  quotedMinor: bigint;
  spreadBps: number;
  limitBps: number;
  minimumMinor: bigint;
  verdict: Verdict | "stale";
  size?: "large" | "compact";
  quoteLabel?: string;
}

function scaleMaxPercent(limit: number, spread: number, minimum: number): number {
  const need = 1.25 * Math.max(limit, spread, minimum);
  return need <= 2 ? 2 : Math.ceil(need / 0.5) * 0.5;
}

const VERDICT_WORDS: Record<Props["verdict"], string> = {
  within: "within your limit",
  "at-limit": "close to your limit",
  beyond: "beyond your limit",
  stale: "paused: market data is old",
};

export function SpreadMeter({
  title,
  marketMinor,
  quotedMinor,
  spreadBps,
  limitBps,
  minimumMinor,
  verdict,
  size = "large",
  quoteLabel = "Your quote",
}: Props) {
  const reduce = useReducedMotion();
  const spreadPct = Math.max(0, spreadBps / 100);
  const limitPct = limitBps / 100;
  const minimumPct =
    minimumMinor > 0n ? (Number(marketMinor - minimumMinor) / Number(marketMinor)) * 100 : null;
  const max = scaleMaxPercent(limitPct, spreadPct, minimumPct ?? 0);
  const pos = (p: number) => `${Math.min(100, Math.max(0, (p / max) * 100))}%`;
  const showMinimum = minimumPct !== null && minimumPct >= 0 && minimumPct <= max;
  // The guarantee that applies: the larger of the limit's floor and the minimum (as the contract checks).
  const byLimit = (marketMinor * BigInt(10_000 - limitBps)) / 10_000n;
  const floorMinor = minimumMinor > byLimit ? minimumMinor : byLimit;
  const floorSource = minimumMinor > byLimit ? "your minimum" : "from your limit";
  const sentence =
    `Market ${formatThb(marketMinor)}. ${quoteLabel} ${formatThb(quotedMinor)}, ${formatPercent(spreadBps)} below market. ` +
    `Your limit ${formatPercent(limitBps)}.` +
    (minimumMinor > 0n ? ` Your minimum ${formatThb(minimumMinor)}.` : "") +
    ` Guaranteed at least ${formatThb(floorMinor)}.` +
    ` Verdict: ${VERDICT_WORDS[verdict]}.`;

  return (
    <motion.div
      layout
      className={`meter meter--${verdict} meter--${size}`}
      transition={{ duration: 0.5, ease: EASE }}
    >
      <div className="meter__head">
        <span className="meter__title">{title}</span>
        <span className="meter__scale-note tabular">0 – {max.toFixed(1)}% below market</span>
      </div>
      <div className="meter__track-wrap" role="img" aria-label={sentence}>
        <div className="meter__track" />
        <motion.div
          className="meter__zone"
          animate={{ left: pos(limitPct) }}
          transition={{ duration: 0.6, ease: EASE }}
        />
        <motion.div
          className="meter__gap"
          initial={reduce ? false : { width: "0%" }}
          animate={{ width: pos(spreadPct) }}
          transition={{ duration: 0.9, ease: EASE }}
        />
        <div className="meter__market" />
        <motion.div
          className="meter__limit"
          animate={{ left: pos(limitPct) }}
          transition={{ duration: 0.6, ease: EASE }}
        >
          <span className="meter__limit-label tabular">{formatPercent(limitBps)}</span>
        </motion.div>
        {showMinimum ? (
          <motion.div
            className="meter__minimum"
            initial={reduce ? false : { scale: 0 }}
            animate={{ left: pos(minimumPct), scale: 1 }}
            transition={{ duration: 0.6, ease: EASE }}
          />
        ) : null}
        <motion.div
          className="meter__quote"
          initial={reduce ? false : { left: "0%" }}
          animate={
            verdict === "beyond" && !reduce
              ? { left: pos(spreadPct), x: [0, -6, 6, -4, 4, 0] }
              : { left: pos(spreadPct) }
          }
          transition={{
            left: { type: "spring", stiffness: 120, damping: 18 },
            x: { duration: 0.5, delay: 0.7 },
          }}
        />
      </div>
      <div className="meter__legend">
        <div className="meter__legend-item">
          <span className="meter__glyph meter__glyph--market" aria-hidden="true" />
          <span className="meter__legend-label">Market</span>
          <AnimatedNumber
            className="meter__legend-value"
            value={Number(marketMinor)}
            format={(n) => formatThb(Math.round(n))}
          />
        </div>
        <div className="meter__legend-item">
          <span className="meter__glyph meter__glyph--quote" aria-hidden="true" />
          <span className="meter__legend-label">{quoteLabel}</span>
          <AnimatedNumber
            className="meter__legend-value"
            value={Number(quotedMinor)}
            format={(n) => formatThb(Math.round(n))}
          />
          <span className="meter__legend-note tabular">
            {spreadBps >= 0 ? "−" : "+"}
            {formatPercent(Math.abs(spreadBps))}
          </span>
        </div>
        <div className="meter__legend-item">
          <span className="meter__glyph meter__glyph--minimum" aria-hidden="true" />
          <span className="meter__legend-label">Guaranteed at least</span>
          <span className="meter__legend-value tabular">{formatThb(floorMinor)}</span>
          <span className="meter__legend-note">{floorSource}</span>
        </div>
      </div>
      <p className="sr-only" aria-live="polite">
        {VERDICT_WORDS[verdict]}
      </p>
    </motion.div>
  );
}
