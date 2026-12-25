"use client";

import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { APP_NAME } from "@/lib/config";
import { FLOW, type Scene } from "@/lib/journey";
import { EASE, Icon } from "./ui";

const LABELS: Record<(typeof FLOW)[number], string> = {
  recipient: "Recipient",
  amount: "Amount",
  review: "Review",
  track: "Track",
  receipt: "Receipt",
};

interface Props {
  scene: Scene;
  reached: number;
  theme: "light" | "dark";
  onTheme: () => void;
  onNavigate: (s: Scene) => void;
  /** True when payments run on Stellar testnet; false for the in-browser preview. */
  live: boolean;
}

export function TopBar({ scene, reached, theme, onTheme, onNavigate, live }: Props) {
  const [about, setAbout] = useState(false);
  // Side scenes keep the step they belong to.
  const flowScene = scene === "refused" ? "amount" : scene === "bridge" ? "recipient" : scene;
  const index = FLOW.indexOf(flowScene as (typeof FLOW)[number]);
  return (
    <header className="topbar">
      <button
        type="button"
        className="brand"
        onClick={() => onNavigate("home")}
        aria-label={`${APP_NAME}, home`}
      >
        <motion.svg
          width="30"
          height="30"
          viewBox="0 0 32 32"
          aria-hidden="true"
          whileHover={{ rotate: -8 }}
        >
          <rect x="1" y="1" width="30" height="30" rx="9" fill="var(--color-accent)" />
          <path
            d="M8 20h16"
            stroke="var(--color-accent-contrast)"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
          <motion.circle
            cy="20"
            r="3.5"
            fill="var(--color-accent-contrast)"
            initial={{ cx: 8 }}
            animate={{ cx: 13 }}
            transition={{ duration: 1.2, ease: EASE, delay: 0.3 }}
          />
          <path
            d="M21 9v7"
            stroke="var(--color-accent-contrast)"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
        </motion.svg>
        <span className="brand__word">{APP_NAME}</span>
      </button>

      <AnimatePresence>
        {index >= 0 ? (
          <motion.nav
            className="rail"
            aria-label="Payment steps"
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.4, ease: EASE }}
          >
            {FLOW.map((s, i) => {
              const current = i === index;
              const enabled = i <= reached;
              return (
                <button
                  key={s}
                  type="button"
                  className={`rail__step ${i < index ? "is-done" : ""} ${current ? "is-current" : ""}`}
                  aria-current={current ? "step" : undefined}
                  disabled={!enabled}
                  onClick={() => (current ? undefined : onNavigate(s))}
                >
                  {current ? (
                    <motion.span
                      layoutId="rail-pill"
                      className="rail__pill"
                      transition={{ type: "spring", stiffness: 400, damping: 34 }}
                    />
                  ) : null}
                  <span className="rail__num tabular">
                    {i < index ? <Icon name="check" size={12} /> : i + 1}
                  </span>
                  <span className="rail__label">{LABELS[s]}</span>
                </button>
              );
            })}
          </motion.nav>
        ) : null}
      </AnimatePresence>

      <div className="topbar__end">
        <div className="preview-chip-wrap">
          <button
            type="button"
            className="preview-chip"
            aria-expanded={about}
            onClick={() => setAbout((v) => !v)}
          >
            <span className="live-dot" aria-hidden="true" />
            {live ? "Stellar testnet" : "Preview"}
          </button>
          <AnimatePresence>
            {about ? (
              <motion.div
                className="popover"
                role="dialog"
                aria-label={live ? "About testnet mode" : "About this preview"}
                initial={{ opacity: 0, y: -6, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.98 }}
                transition={{ duration: 0.2, ease: EASE }}
              >
                <p>
                  <strong>The market rate is live.</strong> It is read from the Reflector price
                  oracle on Stellar testnet.
                </p>
                {live ? (
                  <p>
                    <strong>Payments run on the deployed contracts.</strong> A test wallet in this
                    browser, or your own Freighter account, signs with test USDC: escrow, the rate
                    check, your family&rsquo;s confirmation and the receipt are real testnet
                    transactions. The baht payout itself is simulated until the payout partner is
                    connected. No real money moves.
                  </p>
                ) : (
                  <p>
                    <strong>This is the instant preview.</strong> Offers, payouts and confirmations
                    are simulated in your browser with compressed timings. Nothing is submitted. No
                    money moves.
                  </p>
                )}
                <button type="button" className="link" onClick={() => setAbout(false)}>
                  Close
                </button>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>
        <button
          type="button"
          className={`navlink ${scene === "board" ? "is-active" : ""}`}
          onClick={() => onNavigate("board")}
        >
          <Icon name="chart" size={18} />
          <span>Spread Board</span>
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={onTheme}
          aria-label={theme === "dark" ? "Use light theme" : "Use dark theme"}
        >
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={theme}
              initial={{ rotate: -90, opacity: 0 }}
              animate={{ rotate: 0, opacity: 1 }}
              exit={{ rotate: 90, opacity: 0 }}
              transition={{ duration: 0.25 }}
              style={{ display: "inline-flex" }}
            >
              <Icon name={theme === "dark" ? "sun" : "moon"} size={18} />
            </motion.span>
          </AnimatePresence>
        </button>
      </div>
    </header>
  );
}
