"use client";

import { AnimatePresence, motion } from "motion/react";
import { useState, type ReactNode } from "react";
import { txUrl } from "@/lib/chain";
import { fystackTxHash, payoutKind } from "@tuladhara/sdk";
import { formatThb, formatTime, formatUsdc, parseThb } from "@/lib/format";
import { refundPath, type Transfer, type TransferState } from "@/lib/journey";
import { refundOf } from "@/lib/rate";
import type { Journey } from "../Experience";
import { AnimatedNumber, Button, EASE, Icon, Pill, SplitHeadline } from "../ui";

type StepStatus = "done" | "current" | "problem" | "upcoming";
interface Step {
  key: string;
  at: number | undefined;
  tx?: string | undefined;
  title: string;
  body: string;
  status: StepStatus;
}

function steps(t: Transfer, now: number): Step[] {
  const name = t.recipient.holderName ?? "your family";
  const windowEnded = t.state === "Funded" && now >= t.payWindowEndsAt;
  const s = (state: TransferState, title: string, body: string): Omit<Step, "status"> => ({
    key: state,
    at: t.at[state],
    tx: t.chain?.txs[state],
    title,
    body,
  });
  const list: Omit<Step, "status">[] = [
    s(
      "Opened",
      "Request approved",
      `You approved ${formatUsdc(t.usdc)} with a ${(t.limitBps / 100).toFixed(2)}% limit.`,
    ),
    s("EscrowReady", "Escrow ready", "A safe holding place for this payment is set up."),
    s(
      "Funded",
      t.at.Funded ? "Funds secured" : "Securing funds",
      t.at.Funded
        ? `Your ${formatUsdc(t.usdc)} is held until ${name} is paid.`
        : "Moving your USDC into holding. Usually under a minute.",
    ),
  ];
  if (refundPath(t, now)) {
    const failed = t.state === "Funded" && !windowEnded && t.error !== null;
    list.push({
      key: "Timeout",
      at: windowEnded || t.at.Refunded ? t.payWindowEndsAt : undefined,
      title:
        windowEnded || t.at.Refunded
          ? "Payout took too long"
          : failed
            ? "Payout did not go through"
            : "Paying out",
      body:
        windowEnded || t.at.Refunded
          ? "The payout partner did not pay within the window."
          : `Pay window ends ${formatTime(t.payWindowEndsAt)}.`,
    });
    list.push(
      s(
        "Refunded",
        t.at.Refunded ? "Funds returned" : "Funds return to you",
        t.at.Refunded
          ? `${formatUsdc(refundOf(t.usdc).net)} is back with you, less the 0.3% escrow fee.`
          : `If the payout does not happen, you can reclaim ${formatUsdc(refundOf(t.usdc).net)}: the escrow keeps 0.3%.`,
      ),
    );
  } else {
    list.push(
      s(
        "Paid",
        t.at.Paid ? "Paid out" : "Paying out",
        t.at.Paid
          ? payoutKind(t.payoutOrderId) === "unverified"
            ? `${formatThb(t.paidMinor ?? 0n)} reported paid, but the payout is not verified (order ${t.payoutOrderId}); no payout partner is connected.`
            : payoutKind(t.payoutOrderId) !== "measured"
              ? t.mode === "testnet"
                ? `${formatThb(t.paidMinor ?? 0n)} reported paid${fystackTxHash(t.payoutOrderId) ? ", and a Fystack MPC wallet sent the USDC leg on the testnet" : ""}. The contract re-checked it against the market; the baht transfer itself is simulated, so the spread stays the quoted one.`
                : `${formatThb(t.paidMinor ?? 0n)} reported paid in this preview. Nothing was sent; the payout is simulated.`
              : `${formatThb(t.paidMinor ?? 0n)} paid by the payout partner (order ${t.payoutOrderId}).`
          : `The payout partner is sending ${formatThb(t.quotedMinor)}.`,
      ),
    );
    if (t.at.Disputed) {
      const refunded = t.at.Refunded !== undefined;
      list.push(
        s(
          "Disputed",
          "Shortfall reported",
          `${name} said ${formatThb(t.deliveredMinor ?? 0n)} arrived.${t.at.Resolved || refunded ? "" : " A reviewer is checking."}`,
        ),
      );
      list.push(
        refunded
          ? s(
              "Refunded",
              "Funds returned",
              `The reviewer did not decide in time. ${formatUsdc(refundOf(t.usdc).net)} is back with you, less the 0.3% escrow fee.`,
            )
          : s(
              "Resolved",
              "Reviewer decided",
              t.compensationUsdc !== null
                ? `${formatUsdc(t.compensationUsdc)} returned to you for the gap.`
                : t.at.Resolved
                  ? "The reviewer has decided and the escrow was split."
                  : "Usually within 5 days.",
            ),
      );
    } else {
      list.push(
        s(
          "Delivered",
          "Family confirmed",
          t.deliveredMinor !== null
            ? `They said ${formatThb(t.deliveredMinor)} arrived.`
            : `Waiting for ${name} to confirm.`,
        ),
      );
      list.push(s("Finalized", "Done", "Receipt published."));
    }
  }
  let currentGiven = false;
  return list.map((x) => {
    const problem =
      (x.key === "Timeout" && x.at !== undefined) ||
      (x.key === "Disputed" && x.at !== undefined && !t.at.Resolved && !t.at.Refunded);
    if (problem) return { ...x, status: "problem" };
    if (x.at !== undefined) return { ...x, status: "done" };
    if (!currentGiven) {
      currentGiven = true;
      return { ...x, status: "current" };
    }
    return { ...x, status: "upcoming" };
  });
}

export function TrackScene({ j }: { j: Journey }) {
  const t = j.transfer;
  if (!t) return null;
  const list = steps(t, j.now);
  const doneCount = list.filter((s) => s.status === "done").length;
  const windowEnded = t.state === "Funded" && j.now >= t.payWindowEndsAt;
  const closed = t.state === "Finalized" || t.state === "Resolved" || t.state === "Refunded";

  const pill =
    t.state === "Refunded" ? (
      <Pill tone="neutral">Refunded</Pill>
    ) : closed ? (
      <Pill tone="accent">Done</Pill>
    ) : t.state === "Disputed" ? (
      <Pill tone="caution">Under review</Pill>
    ) : windowEnded ? (
      <Pill tone="danger">Pay window ended</Pill>
    ) : t.state === "Paid" ? (
      <Pill tone="info">Waiting for your family</Pill>
    ) : (
      <Pill tone="info">In progress</Pill>
    );

  return (
    <section className="panel-scene panel-scene--wide" aria-labelledby="track-title">
      <div className="scene-head">
        <span className="eyebrow">Payment {t.id}</span>
        <div className="track-head">
          <SplitHeadline
            as="h1"
            id="track-title"
            className="h1"
            text={closed ? "It is settled." : "Your payment is on its way."}
          />
          {pill}
        </div>
        <AnimatedNumber
          className="display-amount"
          value={Number(t.quotedMinor)}
          format={(n) => formatThb(Math.round(n))}
        />
        {t.mode === "testnet" ? (
          <p className="muted small">
            Running on Stellar testnet with test USDC. Each step links to its transaction.
          </p>
        ) : null}
      </div>

      <AnimatePresence>
        {t.progress ? (
          <motion.div
            key="progress"
            className="alert alert--accent"
            role="status"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
          >
            <span className="spinner" aria-hidden="true" />
            <p>
              <strong>{t.progress}…</strong> Each step waits for the network to confirm, usually
              about 5 seconds.
            </p>
          </motion.div>
        ) : t.error ? (
          <motion.div
            key="error"
            className="alert alert--danger"
            role="alert"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
          >
            <Icon name="alert" />
            <div>
              <p>
                <strong>That step did not go through.</strong> {t.error}
              </p>
              {t.mode === "testnet" && t.chain?.id != null ? (
                <Button variant="secondary" icon="refresh" onClick={j.retry}>
                  Try again
                </Button>
              ) : t.state === "Opened" && !t.at.Opened ? (
                <Button variant="secondary" icon="arrowLeft" onClick={() => j.go("amount")}>
                  Back to the amount
                </Button>
              ) : null}
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <div className="track-grid">
        <ol className="timeline card" aria-live="polite">
          <motion.span
            className="timeline__progress"
            aria-hidden="true"
            animate={{ scaleY: Math.min(1, doneCount / Math.max(1, list.length - 1)) }}
            transition={{ duration: 0.8, ease: EASE }}
          />
          {list.map((s, i) => (
            <motion.li
              key={s.key}
              className={`timeline__item is-${s.status}`}
              initial={{ opacity: 0, x: -16 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.05 * i, duration: 0.5, ease: EASE }}
            >
              <span className="timeline__dot" aria-hidden="true">
                <AnimatePresence mode="wait">
                  {s.status === "done" ? (
                    <motion.span
                      key="d"
                      initial={{ scale: 0, rotate: -45 }}
                      animate={{ scale: 1, rotate: 0 }}
                      transition={{ type: "spring", stiffness: 400, damping: 18 }}
                    >
                      <Icon name="check" size={14} />
                    </motion.span>
                  ) : s.status === "problem" ? (
                    <motion.span key="p" initial={{ scale: 0 }} animate={{ scale: 1 }}>
                      <Icon name="alert" size={14} />
                    </motion.span>
                  ) : null}
                </AnimatePresence>
                {s.status === "current" ? <span className="timeline__pulse" /> : null}
              </span>
              <div>
                <p className="timeline__title">
                  {s.title}
                  {s.at ? <span className="timeline__time tabular">{formatTime(s.at)}</span> : null}
                  {s.tx ? (
                    <a
                      className="timeline__tx link"
                      href={txUrl(s.tx)}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`${s.title}: view transaction on Stellar Expert`}
                    >
                      tx <Icon name="external" size={12} />
                    </a>
                  ) : null}
                </p>
                <p className="timeline__body">
                  {s.body} <span className="sr-only">({s.status})</span>
                </p>
              </div>
            </motion.li>
          ))}
        </ol>

        <div className="track-side">
          <AnimatePresence mode="wait">
            {t.state === "Paid" ? (
              <FamilyPhone key="phone" j={j} t={t} />
            ) : t.state === "Disputed" ? (
              <SidePanel key="review" icon="clock" title="A reviewer is checking">
                The difference between what was paid and what arrived is being reviewed. If it is
                confirmed, the gap comes back to you in USDC.
              </SidePanel>
            ) : t.state === "Funded" && refundPath(t, j.now) ? (
              <SidePanel
                key="window"
                icon={windowEnded ? "alert" : "clock"}
                title={
                  windowEnded
                    ? "The payout took too long"
                    : t.error
                      ? "The payout did not go through"
                      : "Waiting for the payout"
                }
              >
                {windowEnded ? (
                  <>
                    You can reclaim your funds now, less the 0.3% escrow fee.
                    <Button className="side-action" icon="refund" onClick={j.reclaim}>
                      Reclaim {formatUsdc(refundOf(t.usdc).net)}
                    </Button>
                  </>
                ) : (
                  <>
                    Reclaim unlocks in{" "}
                    <strong className="tabular">{untilText(t.payWindowEndsAt - j.now)}</strong>.{" "}
                    {t.mode === "testnet"
                      ? "On testnet the pay window is the real 1 hour; keep this page or come back later."
                      : "The live pay window is 1 hour; the preview runs it faster."}
                  </>
                )}
              </SidePanel>
            ) : closed ? (
              <SidePanel key="done" icon="receipt" title="Your receipt is ready">
                It records the market rate, the offer, and what arrived.
                <Button
                  className="side-action"
                  icon="arrowRight"
                  onClick={() => j.openReceipt(t.id)}
                >
                  View receipt
                </Button>
              </SidePanel>
            ) : (
              <SidePanel key="wait" icon="lock" title="Held, not spent">
                Your funds move only when your family is paid, or come back to you, less the 0.3%
                escrow fee, if the payout does not happen.
              </SidePanel>
            )}
          </AnimatePresence>
        </div>
      </div>
    </section>
  );
}

function SidePanel({
  icon,
  title,
  children,
}: {
  icon: "clock" | "alert" | "receipt" | "lock";
  title: string;
  children: ReactNode;
}) {
  return (
    <motion.div
      className="card side-panel"
      initial={{ opacity: 0, y: 30, rotate: 1 }}
      animate={{ opacity: 1, y: 0, rotate: 0 }}
      exit={{ opacity: 0, y: -20 }}
      transition={{ duration: 0.5, ease: EASE }}
    >
      <span className="side-panel__icon">
        <Icon name={icon} size={22} />
      </span>
      <h2 className="h3">{title}</h2>
      <div className="side-panel__body">{children}</div>
    </motion.div>
  );
}

function FamilyPhone({ j, t }: { j: Journey; t: Transfer }) {
  const [less, setLess] = useState(false);
  const [text, setText] = useState(
    (Math.max(0, Number(t.paidMinor ?? 0n) - 50_000) / 100).toFixed(2),
  );
  const typed = parseThb(text);
  const over = typed !== null && t.paidMinor !== null && typed > t.paidMinor;
  const invalid = typed === null || over;
  const short = !invalid && typed < t.floorMinor;
  return (
    <motion.div
      className="phone"
      initial={{ opacity: 0, y: 80, rotate: 6 }}
      animate={{ opacity: 1, y: 0, rotate: 0 }}
      exit={{ opacity: 0, y: 40, rotate: -4 }}
      transition={{ type: "spring", stiffness: 140, damping: 18 }}
      aria-label="Your family's screen"
      role="group"
    >
      <span className="phone__notch" aria-hidden="true" />
      <p className="phone__kicker">Your family sees</p>
      <p className="phone__title">Did {formatThb(t.paidMinor ?? 0n)} arrive?</p>
      <p className="phone__body">
        Paid by PromptPay to the account ending {t.recipient.last4}. Guaranteed at least{" "}
        {formatThb(t.floorMinor)}.
      </p>
      <AnimatePresence mode="wait">
        {less ? (
          <motion.div
            key="less"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
          >
            <label className="field">
              <span className="field__label">How much arrived?</span>
              <span className="field__control">
                <span className="field__unit field__unit--pre">฿</span>
                <input
                  inputMode="decimal"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  aria-invalid={invalid}
                  aria-describedby={invalid ? "arrived-help" : undefined}
                />
              </span>
              {invalid ? (
                <span id="arrived-help" className="field__help is-error">
                  {over
                    ? `That is more than the ${formatThb(t.paidMinor ?? 0n)} that was paid.`
                    : "Enter an amount like 3,300.50."}
                </span>
              ) : null}
            </label>
            <div className="phone__actions">
              <Button variant="secondary" onClick={() => setLess(false)}>
                Back
              </Button>
              <Button
                variant={short ? "danger" : "primary"}
                disabled={invalid}
                onClick={() => typed !== null && j.familyConfirm(typed)}
              >
                {short ? "Send to a reviewer" : "Confirm this amount"}
              </Button>
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="ask"
            className="phone__actions"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <Button
              size="lg"
              icon="check"
              loading={t.progress !== null}
              onClick={() => j.familyConfirm(t.paidMinor ?? 0n)}
            >
              Yes, it arrived
            </Button>
            <Button variant="secondary" onClick={() => setLess(true)}>
              It was less
            </Button>
          </motion.div>
        )}
      </AnimatePresence>
      {t.mode === "preview" ? (
        <button type="button" className="link phone__skip" onClick={j.finishOptimistically}>
          They did not answer: end the challenge window
        </button>
      ) : (
        <p className="phone__skip muted small">
          If they do not answer within 24 hours, the payment can be settled without them. Someone
          has to start that.
        </p>
      )}
    </motion.div>
  );
}

function untilText(ms: number): string {
  const secs = Math.max(0, Math.ceil(ms / 1000));
  if (secs < 120) return `${secs} s`;
  return `${Math.ceil(secs / 60)} min`;
}
