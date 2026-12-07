"use client";

import { AnimatePresence, motion } from "motion/react";
import { useState, type ReactNode } from "react";
import { formatThb, formatTime, formatUsdc } from "@/lib/format";
import type { Transfer, TransferState } from "@/lib/journey";
import type { Journey } from "../Experience";
import { AnimatedNumber, Button, EASE, Icon, Pill, SplitHeadline } from "../ui";

type StepStatus = "done" | "current" | "problem" | "upcoming";
interface Step {
  key: string;
  at: number | undefined;
  title: string;
  body: string;
  status: StepStatus;
}

function steps(t: Transfer, now: number): Step[] {
  const name = t.recipient.holderName ?? "your family";
  const windowEnded = t.state === "Funded" && now >= t.payWindowEndsAt;
  const s = (state: TransferState, title: string, body: string): Omit<Step, "status"> => ({ key: state, at: t.at[state], title, body });
  const list: Omit<Step, "status">[] = [
    s("Opened", "Request approved", `You approved ${formatUsdc(t.usdc)} with a ${(t.limitBps / 100).toFixed(2)}% limit.`),
    s("EscrowReady", "Escrow ready", "A safe holding place for this payment is set up."),
    s("Funded", t.at.Funded ? "Funds secured" : "Securing funds", t.at.Funded ? `Your ${formatUsdc(t.usdc)} is held until ${name} is paid.` : "Moving your USDC into holding. Usually under a minute."),
  ];
  if (t.scenario === "payout-fails") {
    list.push({
      key: "Timeout",
      at: windowEnded || t.at.Refunded ? t.payWindowEndsAt : undefined,
      title: windowEnded || t.at.Refunded ? "Payout took too long" : "Paying out",
      body: windowEnded || t.at.Refunded ? "The payout partner did not pay within the window." : `Pay window ends ${formatTime(t.payWindowEndsAt)}.`,
    });
    list.push(s("Refunded", "Funds returned", `Your ${formatUsdc(t.usdc)} is back with you.`));
  } else {
    list.push(s("Paid", t.at.Paid ? "Paid out" : "Paying out", t.at.Paid ? `${formatThb(t.paidMinor ?? 0n)} sent by PromptPay.` : `The payout partner is sending ${formatThb(t.quotedMinor)}.`));
    if (t.at.Disputed) {
      list.push(s("Disputed", "Shortfall reported", `${name} said ${formatThb(t.deliveredMinor ?? 0n)} arrived. A reviewer is checking.`));
      list.push(s("Resolved", "Reviewer decided", t.compensationUsdc !== null ? `${formatUsdc(t.compensationUsdc)} returned to you for the gap.` : "Usually within 5 days."));
    } else {
      list.push(s("Delivered", "Family confirmed", t.deliveredMinor !== null ? `They said ${formatThb(t.deliveredMinor)} arrived.` : `Waiting for ${name} to confirm.`));
      list.push(s("Finalized", "Done", "Receipt published."));
    }
  }
  let currentGiven = false;
  return list.map((x) => {
    const problem = (x.key === "Timeout" && x.at !== undefined) || (x.key === "Disputed" && x.at !== undefined && !t.at.Resolved);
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
          <SplitHeadline as="h1" id="track-title" className="h1" text={closed ? "It is settled." : "Your payment is on its way."} />
          {pill}
        </div>
        <AnimatedNumber className="display-amount" value={Number(t.quotedMinor)} format={(n) => formatThb(Math.round(n))} />
      </div>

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
                    <motion.span key="d" initial={{ scale: 0, rotate: -45 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 400, damping: 18 }}>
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
                The difference between what was paid and what arrived is being reviewed. If it is confirmed, the gap comes back to you in USDC.
              </SidePanel>
            ) : t.scenario === "payout-fails" && t.state === "Funded" ? (
              <SidePanel key="window" icon={windowEnded ? "alert" : "clock"} title={windowEnded ? "The payout took too long" : "Waiting for the payout"}>
                {windowEnded ? (
                  <>
                    You can reclaim your funds now.
                    <Button className="side-action" icon="refund" onClick={j.reclaim}>
                      Reclaim {formatUsdc(t.usdc)}
                    </Button>
                  </>
                ) : (
                  <>
                    Reclaim unlocks in <strong className="tabular">{Math.max(0, Math.ceil((t.payWindowEndsAt - j.now) / 1000))} s</strong>. The live pay window is 1 hour;
                    the preview runs it faster.
                  </>
                )}
              </SidePanel>
            ) : closed ? (
              <SidePanel key="done" icon="receipt" title="Your receipt is ready">
                It records the market rate, the offer, and what arrived.
                <Button className="side-action" icon="arrowRight" onClick={() => j.openReceipt(t.id)}>
                  View receipt
                </Button>
              </SidePanel>
            ) : (
              <SidePanel key="wait" icon="lock" title="Held, not spent">
                Your funds move only when your family is paid, or come back to you if the payout does not happen.
              </SidePanel>
            )}
          </AnimatePresence>
        </div>
      </div>
    </section>
  );
}

function SidePanel({ icon, title, children }: { icon: "clock" | "alert" | "receipt" | "lock"; title: string; children: ReactNode }) {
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
  const [text, setText] = useState(((Number(t.paidMinor ?? 0n) - 50_000) / 100).toFixed(2));
  const typed = BigInt(Math.max(0, Math.round(Number(text) * 100)));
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
      <p className="phone__body">Paid by PromptPay to the account ending {t.recipient.last4}. Guaranteed at least {formatThb(t.floorMinor)}.</p>
      <AnimatePresence mode="wait">
        {less ? (
          <motion.div key="less" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
            <label className="field">
              <span className="field__label">How much arrived?</span>
              <span className="field__control">
                <span className="field__unit field__unit--pre">฿</span>
                <input inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} />
              </span>
            </label>
            <div className="phone__actions">
              <Button variant="secondary" onClick={() => setLess(false)}>
                Back
              </Button>
              <Button variant={typed < t.floorMinor ? "danger" : "primary"} onClick={() => j.familyConfirm(typed)}>
                {typed < t.floorMinor ? "Send to a reviewer" : "Confirm this amount"}
              </Button>
            </div>
          </motion.div>
        ) : (
          <motion.div key="ask" className="phone__actions" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <Button size="lg" icon="check" onClick={() => j.familyConfirm(t.paidMinor ?? 0n)}>
              Yes, it arrived
            </Button>
            <Button variant="secondary" onClick={() => setLess(true)}>
              It was less
            </Button>
          </motion.div>
        )}
      </AnimatePresence>
      <button type="button" className="link phone__skip" onClick={j.finishOptimistically}>
        They did not answer: end the challenge window
      </button>
    </motion.div>
  );
}
