"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { DEMO_SPREAD_BPS, LIMITS } from "@/lib/config";
import { formatPercent, formatThb } from "@/lib/format";
import { marketMinorFor } from "@/lib/journey";
import type { Journey } from "../Experience";
import { SpreadMeter } from "../SpreadMeter";
import { AnimatedNumber, Button, Countdown, Icon, Pill, SplitHeadline } from "../ui";

export function AmountScene({ j }: { j: Journey }) {
  const [amountText, setAmountText] = useState(String(j.usdc));
  const [minimumText, setMinimumText] = useState(
    j.minimumMinor > 0n ? (Number(j.minimumMinor) / 100).toFixed(2) : "",
  );
  const [toast, setToast] = useState<string | null>(null);
  const last = useRef<{ usdc: number; quoted: bigint } | null>(null);

  const overCap = j.usdc > LIMITS.maxUsdc;
  const a = j.assessment;
  const expired = j.quote !== null && j.now >= j.quote.expiresAt;
  const floorAtMarket =
    j.ready && j.usdc > 0 && !overCap
      ? (marketMinorFor(j.usdc, j.ready) * BigInt(10_000 - j.limitBps)) / 10_000n
      : null;

  // Toast the change in what the family receives when a quote is refreshed.
  useEffect(() => {
    if (!j.quote) return;
    const prev = last.current;
    if (prev && prev.usdc === j.usdc && prev.quoted !== j.quote.quotedMinor) {
      const delta = j.quote.quotedMinor - prev.quoted;
      setToast(
        `Quote refreshed. Your family now receives ${formatThb(j.quote.quotedMinor)} (${delta >= 0n ? "+" : ""}${formatThb(delta)}).`,
      );
      const t = setTimeout(() => setToast(null), 4000);
      last.current = { usdc: j.usdc, quoted: j.quote.quotedMinor };
      return () => clearTimeout(t);
    }
    last.current = { usdc: j.usdc, quoted: j.quote.quotedMinor };
  }, [j.quote, j.usdc]);

  const onAmount = (v: string) => {
    setAmountText(v);
    const n = Number(v);
    j.setUsdc(Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0);
  };
  const onMinimum = (v: string) => {
    setMinimumText(v);
    const n = Number(v);
    j.setMinimumMinor(Number.isFinite(n) && n > 0 ? BigInt(Math.round(n * 100)) : 0n);
  };

  const verdict = j.stale ? "stale" : a?.verdict;
  const next = () => {
    if (expired) return j.requestQuote();
    if (j.stale || a?.verdict === "beyond") return j.go("refused");
    j.go("review");
  };

  return (
    <section className="panel-scene panel-scene--wide" aria-labelledby="amount-title">
      <div className="scene-head">
        <span className="eyebrow">
          Step 2 of 5 · to {j.recipient?.holderName ?? `PromptPay ••${j.recipient?.last4 ?? ""}`}
        </span>
        <SplitHeadline
          as="h1"
          id="amount-title"
          className="h1"
          text="How much, and how far from market?"
        />
      </div>

      <div className="amount-grid">
        <div className="amount-inputs">
          <label className="field field--amount">
            <span className="field__label">You send</span>
            <span className="field__control">
              <input
                inputMode="decimal"
                value={amountText}
                onChange={(e) => onAmount(e.target.value)}
                aria-invalid={overCap || j.usdc <= 0}
                aria-describedby="amount-help"
              />
              <span className="field__unit">USDC</span>
            </span>
            <span id="amount-help" className={`field__help ${overCap ? "is-error" : ""}`}>
              {overCap
                ? `This test version has a small limit: ${LIMITS.maxUsdc} USDC per payment.`
                : `Up to ${LIMITS.maxUsdc} USDC per payment in this test version.`}
            </span>
          </label>

          <label className="field">
            <span className="field__label">My family must receive at least</span>
            <span className="field__control">
              <span className="field__unit field__unit--pre">฿</span>
              <input
                inputMode="decimal"
                placeholder="Optional"
                value={minimumText}
                onChange={(e) => onMinimum(e.target.value)}
              />
            </span>
          </label>

          <div className="field">
            <span className="field__label" id="limit-label">
              No worse than this under the market rate
            </span>
            <div className="slider">
              <input
                type="range"
                min={10}
                max={300}
                step={5}
                value={j.limitBps}
                aria-labelledby="limit-label"
                aria-valuetext={formatPercent(j.limitBps)}
                onChange={(e) => j.setLimitBps(Number(e.target.value))}
                style={{ ["--fill" as string]: `${((j.limitBps - 10) / 290) * 100}%` }}
              />
              <output className="slider__value tabular">{formatPercent(j.limitBps)}</output>
            </div>
            <span className="field__help">
              {formatPercent(j.limitBps)} is {j.limitBps} basis points.
              {floorAtMarket !== null
                ? ` Your family gets at least ${formatThb(floorAtMarket)} at today’s market.`
                : ""}
            </span>
          </div>
        </div>

        <div className="amount-quote">
          <div className="quote-status">
            <AnimatePresence mode="popLayout">
              {j.quoting || (!j.quote && !overCap && j.usdc > 0) ? (
                <Pill key="l" tone="neutral">
                  Getting a quote…
                </Pill>
              ) : expired ? (
                <Pill key="e" tone="danger">
                  Expired
                </Pill>
              ) : verdict === "stale" ? (
                <Pill key="s" tone="caution">
                  Paused for a moment
                </Pill>
              ) : verdict === "beyond" ? (
                <Pill key="b" tone="danger">
                  Refused
                </Pill>
              ) : verdict === "at-limit" ? (
                <Pill key="a" tone="caution">
                  Close to your limit
                </Pill>
              ) : verdict === "within" ? (
                <Pill key="w" tone="accent">
                  Within your limit
                </Pill>
              ) : null}
            </AnimatePresence>
            {j.quote && !j.quoting ? (
              <Countdown endsAt={j.quote.expiresAt} now={j.now} total={LIMITS.quoteTtlSecs} />
            ) : null}
          </div>

          {a && j.quote ? (
            <SpreadMeter
              title="This offer against the market"
              marketMinor={a.marketMinor}
              quotedMinor={j.quote.quotedMinor}
              spreadBps={a.spread}
              limitBps={j.limitBps}
              minimumMinor={j.minimumMinor}
              verdict={j.stale ? "stale" : a.verdict}
            />
          ) : (
            <div className="meter meter--skeleton" aria-busy="true">
              <span className="skeleton" style={{ width: "40%" }} />
              <span className="skeleton skeleton--track" />
              <span className="skeleton" style={{ width: "70%" }} />
            </div>
          )}

          <AnimatePresence>
            {a?.verdict === "at-limit" && !expired ? (
              <motion.div
                className="alert alert--caution"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
              >
                <Icon name="alert" />
                <p>
                  <strong>Close to your limit.</strong> This offer is {formatPercent(a.spread)}{" "}
                  below the market rate. Your limit is {formatPercent(j.limitBps)}. If the market
                  moves before you approve, we may refuse it.
                </p>
              </motion.div>
            ) : null}
          </AnimatePresence>

          <div className="receives">
            <span className="muted">
              {expired ? "This quote expired. Get a fresh one." : "Your family receives"}
            </span>
            {j.quote && !expired ? (
              <AnimatedNumber
                className="receives__value"
                value={Number(j.quote.quotedMinor)}
                format={(n) => formatThb(Math.round(n))}
              />
            ) : null}
          </div>
          {j.quote && !expired ? (
            <p className="footnote">
              A demo offer: the live market rate less a fixed{" "}
              {formatPercent(Number(DEMO_SPREAD_BPS))} demo spread. No payout partner has quoted it,
              and nobody collects the spread in this build.
            </p>
          ) : null}
        </div>
      </div>

      <div className="scene-actions">
        <Button variant="quiet" icon="arrowLeft" onClick={() => j.go("recipient")}>
          Recipient
        </Button>
        <Button
          size="lg"
          variant={verdict === "beyond" && !expired ? "danger" : "primary"}
          icon={expired ? "refresh" : "arrowRight"}
          disabled={overCap || j.usdc <= 0 || (!j.quote && !j.quoting) || j.quoting}
          loading={j.quoting}
          onClick={next}
        >
          {j.quoting
            ? "Getting a quote"
            : expired
              ? "Get a fresh quote"
              : verdict === "beyond" || verdict === "stale"
                ? "See your options"
                : "Review"}
        </Button>
      </div>

      <AnimatePresence>
        {toast ? (
          <motion.div
            className="toast"
            role="status"
            initial={{ y: 40, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 40, opacity: 0 }}
            transition={{ duration: 0.15 }}
          >
            <Icon name="refresh" size={18} /> {toast}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </section>
  );
}
