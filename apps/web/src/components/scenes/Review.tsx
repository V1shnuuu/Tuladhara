"use client";

import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { CONTRACTS, LIMITS, NETWORK, REFLECTOR_FIAT_TESTNET } from "@/lib/config";
import { formatDate, formatPercent, formatThb, formatUsdc, shortId } from "@/lib/format";
import { thbPerUsd } from "@/lib/journey";
import { refundOf } from "@/lib/rate";
import type { Journey } from "../Experience";
import { SpreadMeter } from "../SpreadMeter";
import { AnimatedNumber, Button, Countdown, EASE, Icon, SplitHeadline } from "../ui";

export function ReviewScene({ j }: { j: Journey }) {
  const [open, setOpen] = useState(false);
  const [approving, setApproving] = useState(false);
  const [asked, setAsked] = useState<string | null>(null);
  const a = j.assessment;
  if (!a || !j.quote || !j.ready || !j.recipient) return null;
  const name = j.recipient.holderName ?? `PromptPay ••${j.recipient.last4}`;
  const age = Math.round(j.now / 1000 - j.ready.timestamp);

  const approve = async () => {
    setApproving(true);
    const r = await j.approve();
    setApproving(false);
    if (r === "refused") j.go("refused");
    else if (r === "expired") j.go("amount");
  };

  return (
    <section className="panel-scene" aria-labelledby="review-title">
      <div className="scene-head">
        <span className="eyebrow">Step 3 of 5</span>
        <SplitHeadline as="h1" id="review-title" className="h1" text={`${name} receives`} />
      </div>

      <motion.div
        className="hero-amount card"
        initial={{ scale: 0.94, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ duration: 0.7, ease: EASE }}
      >
        <AnimatedNumber
          className="hero-amount__value"
          value={Number(j.quote.quotedMinor)}
          format={(n) => formatThb(Math.round(n))}
        />
        <span className="hero-amount__floor">
          <Icon name="shield" size={16} /> Guaranteed at least {formatThb(a.floorMinor)}
        </span>
        <Countdown endsAt={j.quote.expiresAt} now={j.now} total={LIMITS.quoteTtlSecs} />
      </motion.div>

      <div className="card rows">
        <Row k="You send" v={formatUsdc(j.usdc)} />
        <Row k="Market would give" v={formatThb(a.marketMinor)} />
        <Row
          k="Difference from market"
          v={`${formatThb(a.marketMinor - j.quote.quotedMinor)} (${formatPercent(a.spread)})`}
        />
        <Row k="Time to arrive" v="Usually under 15 min" />
      </div>

      <SpreadMeter
        size="compact"
        title="Spread check"
        marketMinor={a.marketMinor}
        quotedMinor={j.quote.quotedMinor}
        spreadBps={a.spread}
        limitBps={j.limitBps}
        minimumMinor={j.minimumMinor}
        verdict={a.verdict}
      />

      <div className="alert alert--info">
        <Icon name="lock" />
        <p>
          <strong>If it fails, you can reclaim your funds.</strong> Your {formatUsdc(j.usdc)} is
          held, not spent, until your family is paid. If the payout does not happen within 1 hour,
          you can take it back{j.mode === "testnet" ? " from the contract yourself" : ""}. The
          escrow keeps a 0.3% fee on a refund ({formatUsdc(refundOf(j.usdc).fee)}), so{" "}
          {formatUsdc(refundOf(j.usdc).net)} comes back.
        </p>
      </div>

      {j.mode === "testnet" && j.chainEnabled ? (
        <div className="card signer">
          <h2 className="h3" id="signer-title">
            How you&rsquo;ll approve
          </h2>
          <div className="signer__options" role="radiogroup" aria-labelledby="signer-title">
            {WALLETS.filter((w) => w.id !== "passkey" || j.passkeys).map((w) => {
              const on = j.senderWallet === w.id;
              const busy = asked === w.id && j.connecting;
              return (
                <button
                  key={w.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-label={w.badge ? `${w.label}, ${w.badge.toLowerCase()}` : w.label}
                  aria-describedby={`signer-${w.id}`}
                  className={`signer__option${on ? " is-on" : ""}`}
                  disabled={j.connecting}
                  onClick={() => {
                    setAsked(w.id);
                    j.chooseSenderWallet(w.id);
                  }}
                >
                  <span className="signer__icon" aria-hidden="true">
                    <Icon name={w.icon} size={20} />
                  </span>
                  <span className="signer__text">
                    <span className="signer__name">{w.label}</span>
                    <span className="signer__desc" id={`signer-${w.id}`}>
                      {busy
                        ? w.id === "passkey"
                          ? "Creating your wallet…"
                          : "Connecting…"
                        : w.desc}
                    </span>
                  </span>
                  {w.badge ? <span className="signer__badge">{w.badge}</span> : null}
                  <span className="signer__check" aria-hidden="true">
                    {on ? <Icon name="check" size={16} /> : null}
                  </span>
                </button>
              );
            })}
          </div>
          {j.passkeys ? (
            <div className="signer__family">
              <span className="signer__family-label" id="family-signer">
                Your family confirms with
              </span>
              <div className="segmented" role="radiogroup" aria-labelledby="family-signer">
                {(
                  [
                    ["passkey", "Their passkey"],
                    ["browser", "Their test wallet"],
                  ] as const
                ).map(([v, label]) => (
                  <button
                    key={v}
                    type="button"
                    role="radio"
                    aria-checked={j.familyWallet === v}
                    className={j.familyWallet === v ? "is-on" : ""}
                    disabled={j.connecting}
                    onClick={() => {
                      setAsked(`family-${v}`);
                      j.chooseFamilyWallet(v);
                    }}
                  >
                    {j.familyWallet === v ? (
                      <motion.span layoutId="seg-family" className="segmented__pill" />
                    ) : null}
                    <span>{asked === `family-${v}` && j.connecting ? "Creating…" : label}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          <p
            className={`signer__note small${j.walletError || j.familyError ? " signer__error" : " muted"}`}
            role="status"
          >
            {[
              j.walletError ??
                (j.senderWallet === "passkey" && j.passkeyAddress
                  ? `Passkey wallet ${shortId(j.passkeyAddress)}: a contract that only your passkey can move. No seed phrase, no XLM: the operator pays every fee.`
                  : j.senderWallet === "freighter" && j.freighterAddress
                    ? `Freighter ${shortId(j.freighterAddress)} on Testnet. Freighter asks you to approve opening and funding, and the first time, adding USDC and buying test USDC.`
                    : ""),
              j.familyError ??
                (j.familyWallet === "passkey" && j.familyPasskeyAddress
                  ? `Family passkey wallet ${shortId(j.familyPasskeyAddress)}: they confirm what arrived with their own passkey, and hold no XLM.`
                  : ""),
            ]
              .filter(Boolean)
              .join(" ")}
          </p>
        </div>
      ) : null}

      <div className="disclosure card">
        <button
          type="button"
          className="disclosure__head"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          Under the hood
          <motion.span
            animate={{ rotate: open ? 180 : 0 }}
            transition={{ duration: 0.2 }}
            style={{ display: "inline-flex" }}
          >
            <Icon name="chevron" />
          </motion.span>
        </button>
        <AnimatePresence initial={false}>
          {open ? (
            <motion.div
              className="disclosure__body"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.35, ease: EASE }}
            >
              <h3 className="h3">Market reading</h3>
              <Row k="Rate" v={`1 USD = ฿${thbPerUsd(j.ready).toFixed(4)}`} />
              <Row k="Age" v={`${age} s, accepted up to ${LIMITS.maxOracleAgeSecs} s`} />
              <Row k="Read at" v={formatDate(j.ready.timestamp * 1000)} />
              <h3 className="h3">Checks that will run when you approve</h3>
              <ul className="checks">
                {[
                  `Offer is no more than ${j.limitBps} bps under market`,
                  j.minimumMinor > 0n
                    ? `Family receives at least ${formatThb(j.minimumMinor)}`
                    : null,
                  `Market reading is under ${LIMITS.maxOracleAgeSecs} s old`,
                  `Amount is within the test limit of ${LIMITS.maxUsdc} USDC`,
                  "Funds stay held until payout or reclaim",
                ]
                  .filter((c): c is string => c !== null)
                  .map((c, i) => (
                    <motion.li
                      key={c}
                      initial={{ opacity: 0, x: -10 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ delay: 0.08 * i }}
                    >
                      <Icon name="check" size={16} /> {c}
                    </motion.li>
                  ))}
              </ul>
              <h3 className="h3">Identifiers</h3>
              <Row
                k="Payment contract"
                v={shortId(CONTRACTS.remittance)}
                href={`${NETWORK.explorer}/contract/${CONTRACTS.remittance}`}
              />
              <Row
                k="Rate guard"
                v={shortId(CONTRACTS.rateGuard)}
                href={`${NETWORK.explorer}/contract/${CONTRACTS.rateGuard}`}
              />
              <Row
                k="Receipts"
                v={shortId(CONTRACTS.receipts)}
                href={`${NETWORK.explorer}/contract/${CONTRACTS.receipts}`}
              />
              <Row
                k="Market feed"
                v={shortId(REFLECTOR_FIAT_TESTNET)}
                href={`${NETWORK.explorer}/contract/${REFLECTOR_FIAT_TESTNET}`}
              />
              <Row k="Network" v={NETWORK.name} />
              <h3 className="h3">Where it runs</h3>
              <div className="segmented" role="radiogroup" aria-label="Where it runs">
                {(
                  [
                    ["testnet", "Stellar testnet"],
                    ["preview", "Instant preview"],
                  ] as const
                ).map(([v, label]) => (
                  <button
                    key={v}
                    type="button"
                    role="radio"
                    aria-checked={j.mode === v}
                    className={j.mode === v ? "is-on" : ""}
                    disabled={v === "testnet" && !j.chainEnabled}
                    title={
                      v === "testnet" && !j.chainEnabled
                        ? (j.chainPaused ?? "Testnet payouts are not available")
                        : undefined
                    }
                    onClick={() => j.setMode(v)}
                  >
                    {j.mode === v ? (
                      <motion.span layoutId="seg-mode" className="segmented__pill" />
                    ) : null}
                    <span>{label}</span>
                  </button>
                ))}
              </div>
              <p className="muted small">
                {!j.chainEnabled && j.chainPaused ? `${j.chainPaused} ` : ""}
                {j.mode === "testnet"
                  ? `Real contracts and test USDC. ${j.senderWallet === "freighter" ? "You sign in Freighter" : j.senderWallet === "passkey" ? "You sign with your passkey" : "A test wallet in this browser signs for you"}; the payout partner is simulated, every on-chain check is real.`
                  : "Runs in your browser with compressed timings. Nothing goes on chain."}
              </p>
              <h3 className="h3">Outcome</h3>
              <div className="segmented" role="radiogroup" aria-label="Outcome">
                {(
                  [
                    ["on-time", "Paid on time"],
                    ["payout-fails", "Payout fails"],
                  ] as const
                ).map(([v, label]) => (
                  <button
                    key={v}
                    type="button"
                    role="radio"
                    aria-checked={j.scenario === v}
                    className={j.scenario === v ? "is-on" : ""}
                    onClick={() => j.setScenario(v)}
                  >
                    {j.scenario === v ? (
                      <motion.span layoutId="seg" className="segmented__pill" />
                    ) : null}
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>

      <AnimatePresence>
        {approving ? (
          <motion.div
            className="alert alert--accent"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
          >
            <Icon name="lock" />
            <p>
              <strong>Securing your funds.</strong> This takes a few seconds. Keep this page open.
            </p>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <div className="scene-actions">
        <Button variant="quiet" icon="arrowLeft" onClick={() => j.go("amount")}>
          Amount
        </Button>
        <Button size="lg" icon="fingerprint" loading={approving} onClick={() => void approve()}>
          {approving ? "Approving" : "Approve this payment"}
        </Button>
      </div>
      <p className="footnote">
        {j.mode === "testnet"
          ? j.senderWallet === "passkey" || j.familyWallet === "passkey"
            ? "Runs on Stellar testnet with test USDC. A passkey never leaves its device; we only see its public key and signatures."
            : "Runs on Stellar testnet with test USDC. Your keys stay with you: in this browser, or in Freighter."
          : "In this preview, approval is simulated and nothing goes on chain. Switch to Stellar testnet under “Under the hood” to sign for real."}
      </p>
    </section>
  );
}

const WALLETS = [
  {
    id: "passkey",
    label: "Passkey",
    icon: "fingerprint",
    badge: "Recommended",
    desc: "Face ID, fingerprint or security key. No seed phrase, no fees.",
  },
  {
    id: "browser",
    label: "Test wallet",
    icon: "lock",
    badge: null,
    desc: "A throwaway key in this browser. Nothing to set up.",
  },
  {
    id: "freighter",
    label: "Freighter",
    icon: "external",
    badge: null,
    desc: "Sign in the Freighter browser extension.",
  },
] as const;

function Row({ k, v, href }: { k: string; v: string; href?: string }) {
  return (
    <div className="row">
      <span className="row__k">{k}</span>
      {href ? (
        <a className="row__v tabular link" href={href} target="_blank" rel="noreferrer">
          {v} <Icon name="external" size={14} />
        </a>
      ) : (
        <span className="row__v tabular">{v}</span>
      )}
    </div>
  );
}
