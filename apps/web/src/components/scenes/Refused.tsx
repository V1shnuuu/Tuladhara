"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { LIMITS } from "@/lib/config";
import { formatPercent, formatThb, formatUsdc } from "@/lib/format";
import { suggestions } from "@/lib/journey";
import type { Journey } from "../Experience";
import { SpreadMeter } from "../SpreadMeter";
import { Button, EASE, Icon, Pill, SplitHeadline } from "../ui";

export function RefusedScene({ j }: { j: Journey }) {
  const [confirming, setConfirming] = useState(false);
  const [tries, setTries] = useState(0);
  const [thenReview, setThenReview] = useState(false);
  const { refreshMarket, go, stale } = j;
  const a = j.assessment;
  const variant = j.stale ? "stale" : (a?.reason ?? "spread");

  // Stale market data: retry every 5 s, three times.
  useEffect(() => {
    if (variant !== "stale" || tries >= 3) return;
    const t = setTimeout(() => {
      setTries((n) => n + 1);
      void refreshMarket();
    }, 5000);
    return () => clearTimeout(t);
  }, [variant, tries, refreshMarket]);

  // Once the market is fresh and the offer acceptable, carry on.
  useEffect(() => {
    if (!stale && (!a || a.verdict !== "beyond")) go(thenReview && a ? "review" : "amount");
  }, [stale, a, thenReview, go]);

  if (!j.ready) return null;
  if (!a || !j.quote) {
    // Stale market data before any quote exists: nothing to compare yet, only the pause to explain.
    if (variant !== "stale") return null;
    const waited = Math.round(j.now / 1000 - j.ready.timestamp);
    return (
      <section className="panel-scene refused" role="status" aria-labelledby="refused-title">
        <div className="scene-head">
          <Pill tone="caution">Paused for a moment</Pill>
          <SplitHeadline
            as="h1"
            id="refused-title"
            className="h1"
            text="Market data is a minute old"
          />
          <p className="lede">
            We will refresh it. We only compare offers against a fresh market rate, so we paused
            instead of guessing.
          </p>
        </div>
        <div className="card rows">
          <Row k="Last market reading" v={`${waited} s ago`} />
          <Row k="We accept up to" v={`${LIMITS.maxOracleAgeSecs} s`} />
          <Row k="Automatic retries" v={`${tries} of 3`} />
        </div>
      </section>
    );
  }
  const s = suggestions(a.spread, j.quote.quotedMinor, j.minimumMinor, j.usdc, j.ready);
  const shortfall = j.minimumMinor - j.quote.quotedMinor;
  const age = Math.round(j.now / 1000 - j.ready.timestamp);

  const title =
    variant === "stale"
      ? "Market data is a minute old"
      : variant === "minimum"
        ? "This offer is below your minimum"
        : "This offer is worse than your limit";

  return (
    <section
      className="panel-scene panel-scene--wide refused"
      role={variant === "stale" ? "status" : "alert"}
      aria-labelledby="refused-title"
    >
      <div className="scene-head">
        <Pill tone={variant === "stale" ? "caution" : "danger"}>
          {variant === "stale" ? "Paused for a moment" : "Refused for you"}
        </Pill>
        <SplitHeadline as="h1" id="refused-title" className="h1" text={title} />
        <p className="lede">
          {variant === "stale"
            ? "We will refresh it. We only compare offers against a fresh market rate, so we paused instead of guessing."
            : variant === "minimum"
              ? `This offer would deliver ${formatThb(shortfall)} less than your minimum. Nothing was sent.`
              : `This offer is ${formatPercent(a.spread)} below the market rate. Your limit is ${formatPercent(j.limitBps)}. Nothing was sent.`}
        </p>
      </div>

      <div className="refused-grid">
        <motion.div
          initial={{ rotate: -1.5, scale: 0.96 }}
          animate={{ rotate: 0, scale: 1 }}
          transition={{ type: "spring", stiffness: 200, damping: 14 }}
        >
          <SpreadMeter
            title="The offer we refused"
            marketMinor={a.marketMinor}
            quotedMinor={j.quote.quotedMinor}
            spreadBps={a.spread}
            limitBps={j.limitBps}
            minimumMinor={j.minimumMinor}
            verdict={variant === "stale" ? "stale" : "beyond"}
          />
        </motion.div>

        <div className="card rows">
          {variant === "stale" ? (
            <>
              <Row k={`Last market reading`} v={`${age} s ago`} />
              <Row k="We accept up to" v={`${LIMITS.maxOracleAgeSecs} s`} />
              <Row k="Automatic retries" v={`${tries} of 3`} />
            </>
          ) : variant === "minimum" ? (
            <>
              <Row k="Family would get" v={formatThb(j.quote.quotedMinor)} />
              <Row k="Your minimum" v={formatThb(j.minimumMinor)} />
              <Row k="Short by" v={formatThb(shortfall)} danger />
              <Row
                k={`Spread (${formatPercent(a.spread)}, within your ${formatPercent(j.limitBps)})`}
                v="OK"
              />
            </>
          ) : (
            <>
              <Row k="Measured spread" v={formatPercent(a.spread)} danger />
              <Row k="Your limit" v={formatPercent(j.limitBps)} />
              <Row k="Family would get" v={formatThb(j.quote.quotedMinor)} />
              <Row k="Short of your limit by" v={formatThb(a.floorMinor - j.quote.quotedMinor)} />
            </>
          )}
          <div className="choices">
            <span className="muted">Your choices</span>
            <span>
              Send <strong>{formatUsdc(j.usdc)}</strong>
              {j.minimumMinor > 0n ? (
                <>
                  {" "}
                  · at least <strong>{formatThb(j.minimumMinor)}</strong>
                </>
              ) : null}{" "}
              · no worse than <strong>{formatPercent(j.limitBps)}</strong>
            </span>
            <button type="button" className="link" onClick={() => j.go("amount")}>
              <Icon name="edit" size={14} /> Edit
            </button>
          </div>
        </div>
      </div>

      <div className="scene-actions">
        {variant === "stale" ? (
          <Button size="lg" icon="refresh" onClick={() => void j.refreshMarket()}>
            Refresh now
          </Button>
        ) : variant === "minimum" ? (
          <>
            <Button variant="secondary" onClick={() => j.setUsdc(s.usdc)}>
              Send {s.usdc.toFixed(2)} USDC instead
            </Button>
            <Button size="lg" onClick={() => j.setMinimumMinor(s.minimumMinor)}>
              Lower my minimum to {formatThb(s.minimumMinor)}
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="secondary"
              icon="refresh"
              onClick={() => (j.requestQuote(), j.go("amount"))}
            >
              Keep {formatPercent(j.limitBps)} and check again
            </Button>
            <Button size="lg" onClick={() => setConfirming(true)}>
              Raise my limit to {formatPercent(s.limitBps)}
            </Button>
          </>
        )}
      </div>
      <p className="footnote">
        {variant === "stale"
          ? "Your money has not moved."
          : variant === "minimum"
            ? `${s.usdc.toFixed(2)} USDC delivers about ${formatThb(j.minimumMinor)} at this offer.`
            : "Offers change every minute. We will not send unless an offer is within your limit."}
      </p>

      <AnimatePresence>
        {confirming ? (
          <motion.div
            className="modal-scrim"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setConfirming(false)}
          >
            <motion.div
              className="modal card"
              role="dialog"
              aria-modal="true"
              aria-labelledby="raise-title"
              initial={{ y: 40, scale: 0.96, opacity: 0 }}
              animate={{ y: 0, scale: 1, opacity: 1 }}
              exit={{ y: 20, scale: 0.98, opacity: 0 }}
              transition={{ duration: 0.35, ease: EASE }}
              onClick={(e) => e.stopPropagation()}
            >
              <h2 id="raise-title" className="h2">
                Raise your limit to {formatPercent(s.limitBps)}?
              </h2>
              <p>
                Your family would receive {formatThb(j.quote.quotedMinor)}, which is{" "}
                {formatThb(a.marketMinor - j.quote.quotedMinor)} below the market amount. This
                applies to this payment only.
              </p>
              <div className="scene-actions">
                <Button variant="secondary" onClick={() => setConfirming(false)}>
                  Keep {formatPercent(j.limitBps)}
                </Button>
                <Button
                  autoFocus
                  onClick={() => {
                    setThenReview(true);
                    setConfirming(false);
                    j.setLimitBps(s.limitBps);
                  }}
                >
                  Raise to {formatPercent(s.limitBps)} and review
                </Button>
              </div>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </section>
  );
}

function Row({ k, v, danger }: { k: string; v: string; danger?: boolean }) {
  return (
    <div className="row">
      <span className="row__k">{k}</span>
      <span className={`row__v tabular ${danger ? "is-danger" : ""}`}>{v}</span>
    </div>
  );
}
