"use client";

import { motion } from "motion/react";
import { CORRIDOR, DEMO_SPREAD_BPS, REFLECTOR_FIAT_TESTNET, NETWORK } from "@/lib/config";
import { ago, formatThb, formatPercent, shortId } from "@/lib/format";
import { marketMinorFor, spreadStats, thbPerUsd } from "@/lib/journey";
import { spreadBps } from "@/lib/rate";
import type { Journey } from "../Experience";
import { SpreadMeter } from "../SpreadMeter";
import { AnimatedNumber, Button, Icon, InView, SplitHeadline, rise, stagger } from "../ui";

const SAMPLE_USDC = 500;

const RIBBON = [
  "Rate checked against a live oracle",
  "Money held, not spent, until your family is paid",
  "Approve with a passkey",
  "No XLM needed",
  "Every payout leaves a public receipt",
];

const FEATURES = [
  {
    icon: "fingerprint",
    title: "Sign with a passkey",
    body: "Your wallet is a Soroban contract that only your device's passkey can move. Face ID or a fingerprint, no seed phrase.",
  },
  {
    icon: "shield",
    title: "The contract refuses bad rates",
    body: "Each payment is checked on chain against Reflector's price feed. Worse than your limit, and it never opens.",
  },
  {
    icon: "lock",
    title: "Nobody needs XLM",
    body: "We pay the network fees and your family's account reserve, so neither of you has to buy a token first.",
  },
  {
    icon: "receipt",
    title: "Receipts anyone can check",
    body: "Your family's confirmation is a contract event. The Spread Board reads them live from the network.",
  },
] as const;

const STEPS = [
  {
    title: "Set your guarantee.",
    body: "Choose the least your family should get and how far from market you accept.",
  },
  {
    title: "We check every offer.",
    body: "If it is worse than your limit, the payment does not go ahead.",
  },
  {
    title: "Family confirms.",
    body: "They tap once to say it arrived. A public receipt records what arrived and the spread against the market.",
  },
];

export function Home({ j }: { j: Journey }) {
  const m = j.ready;
  const market = m ? marketMinorFor(SAMPLE_USDC, m) : null;
  const quoted = market !== null ? (market * (10_000n - DEMO_SPREAD_BPS)) / 10_000n : null;
  // Rounded up, as the contract measures it, so the caption matches the meter.
  const sampleSpread =
    market !== null && quoted !== null ? Number(spreadBps(market, quoted)) : null;
  const stats = spreadStats(j.receipts);

  return (
    <div className="home">
      <section className="hero">
        <motion.div className="hero__copy" variants={stagger} initial="hidden" animate="show">
          <motion.p variants={rise} className="eyebrow">
            USDC to {CORRIDOR.country} · {CORRIDOR.currencyName}
          </motion.p>
          <SplitHeadline
            className="display"
            text="See the rate before you send. Refuse it if it is worse."
          />
          <motion.p variants={rise} className="lede">
            You set how far below the market rate you will accept. We stop the payment if the offer
            is worse, and your family confirms what arrived.
          </motion.p>
          <motion.div variants={rise} className="hero__actions">
            <Button size="lg" icon="arrowRight" onClick={() => j.go("recipient")}>
              Send money
            </Button>
            <Button size="lg" variant="secondary" onClick={() => j.go("board")}>
              See the Spread Board
            </Button>
            {j.unfinishedBridge ? (
              <Button size="lg" variant="secondary" onClick={() => j.go("bridge")}>
                Finish your transfer from Ethereum
              </Button>
            ) : null}
          </motion.div>
        </motion.div>

        <motion.div
          className="hero__panel"
          initial={{ opacity: 0, y: 40, rotateX: 12 }}
          animate={{ opacity: 1, y: 0, rotateX: 0 }}
          transition={{ duration: 1.1, ease: [0.2, 0.8, 0.2, 1], delay: 0.35 }}
        >
          <div className="ticker card">
            <div className="ticker__row">
              <span className="ticker__label">
                <span className={`live-dot ${m ? "" : "is-idle"}`} aria-hidden="true" /> Market
                rate, live
              </span>
              <span className="ticker__age tabular">
                {m ? `oracle reading ${ago(j.now / 1000 - m.timestamp)}` : "reading…"}
              </span>
            </div>
            <div className="ticker__value">
              <span className="ticker__unit">1 USD =</span>
              {m ? (
                <AnimatedNumber
                  className="ticker__num"
                  value={thbPerUsd(m)}
                  format={(n) => `฿${n.toFixed(4)}`}
                />
              ) : (
                <span className="skeleton skeleton--num" />
              )}
            </div>
            <a
              className="ticker__source"
              href={`${NETWORK.explorer}/contract/${REFLECTOR_FIAT_TESTNET}`}
              target="_blank"
              rel="noreferrer"
            >
              Reflector · {shortId(REFLECTOR_FIAT_TESTNET)} <Icon name="external" size={14} />
            </a>
            {j.market.kind === "error" ? (
              <p className="ticker__error">The market feed is not answering. Retrying.</p>
            ) : null}
          </div>

          {market !== null && quoted !== null ? (
            <SpreadMeter
              title={`Today, ${SAMPLE_USDC} USDC to ${CORRIDOR.country}`}
              marketMinor={market}
              quotedMinor={quoted}
              spreadBps={sampleSpread ?? 0}
              limitBps={100}
              minimumMinor={0n}
              verdict="within"
            />
          ) : (
            <div className="meter meter--skeleton" aria-busy="true">
              <span className="skeleton" style={{ width: "50%" }} />
              <span className="skeleton skeleton--track" />
              <span className="skeleton" style={{ width: "80%" }} />
            </div>
          )}
          <p className="hint">
            Illustration: an offer {sampleSpread !== null ? formatPercent(sampleSpread) : "0.6%"}{" "}
            under market against a 1.00% limit, at the live rate.
          </p>
        </motion.div>
      </section>

      <div className="ribbon" aria-hidden="true">
        <div className="ribbon__track">
          {Array.from({ length: 2 }, (_, k) => (
            <span key={k}>
              {RIBBON.map((r) => (
                <span key={r} className="ribbon__item">
                  {r}
                  <span className="ribbon__dot">·</span>
                </span>
              ))}
            </span>
          ))}
        </div>
      </div>

      <section className="steps" aria-labelledby="how">
        <InView>
          <h2 id="how" className="h1">
            How it works
          </h2>
        </InView>
        <ol className="steps__list">
          {STEPS.map((s, i) => (
            <InView key={s.title} as="li" delay={i * 0.12} className="step card">
              <span className="step__num tabular">0{i + 1}</span>
              <p>
                <strong>{s.title}</strong> {s.body}
              </p>
            </InView>
          ))}
        </ol>
      </section>

      <section className="features" aria-labelledby="stellar">
        <InView className="features__head">
          <h2 id="stellar" className="h1">
            Built on Stellar
          </h2>
          <p className="lede">The guarantees are in the contracts, not in our promises.</p>
        </InView>
        <ul className="features__list">
          {FEATURES.map((f, i) => (
            <InView key={f.title} as="li" delay={i * 0.08} className="feature card">
              <span className="feature__icon" aria-hidden="true">
                <Icon name={f.icon} size={22} />
              </span>
              <h3 className="h3">{f.title}</h3>
              <p className="muted">{f.body}</p>
            </InView>
          ))}
        </ul>
      </section>

      <InView className="stats card">
        <div className="stat">
          <span className="stat__value tabular">
            {stats.averageBps !== null ? formatPercent(stats.averageBps) : "—"}
          </span>
          <span className="stat__label">average measured spread, {CORRIDOR.country}</span>
        </div>
        <div className="stat">
          <span className="stat__value tabular">{stats.measured}</span>
          <span className="stat__label">measured receipts</span>
        </div>
        <div className="stat">
          <span className="stat__value tabular">{stats.volume.toFixed(2)}</span>
          <span className="stat__label">USDC sent</span>
        </div>
        {stats.measured === 0 ? (
          <p className="stats__empty">
            <strong>No measured receipts yet.</strong>{" "}
            {stats.simulated > 0
              ? `${stats.simulated} receipt${stats.simulated === 1 ? "" : "s"} used a simulated payout, so ${stats.simulated === 1 ? "its" : "their"} spread is the quoted spread and is left out. `
              : ""}
            {stats.unverified > 0
              ? `${stats.unverified} receipt${stats.unverified === 1 ? "" : "s"} ${stats.unverified === 1 ? "has a payout that is" : "have payouts that are"} not verified and ${stats.unverified === 1 ? "is" : "are"} left out. `
              : ""}
            The first payment paid out by the payout partner will set the average spread here.
            {market !== null
              ? ` At today’s rate, ${SAMPLE_USDC} USDC is ${formatThb(market)} at market.`
              : ""}
          </p>
        ) : null}
      </InView>
    </div>
  );
}
