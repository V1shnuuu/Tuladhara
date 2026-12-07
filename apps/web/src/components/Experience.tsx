"use client";

import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { LIMITS } from "@/lib/config";
import {
  FLOW,
  newId,
  previewQuote,
  receiptOf,
  type Market,
  type Quote,
  type ReceiptView,
  type Scenario,
  type Scene,
  type Transfer,
  type TransferState,
} from "@/lib/journey";
import type { Recipient } from "@/lib/promptpay";
import { assess, usdcToStroops, type Assessment } from "@/lib/rate";
import { useMarket, useNow, type MarketStatus } from "@/lib/useMarket";
import { Backdrop, type Mood } from "./Backdrop";
import { TopBar } from "./TopBar";
import { EASE } from "./ui";
import { Home } from "./scenes/Home";
import { RecipientScene } from "./scenes/Recipient";
import { AmountScene } from "./scenes/Amount";
import { RefusedScene } from "./scenes/Refused";
import { ReviewScene } from "./scenes/Review";
import { TrackScene } from "./scenes/Track";
import { ReceiptScene } from "./scenes/Receipt";
import { BoardScene } from "./scenes/Board";

const ORDER: Record<Scene, number> = { home: 0, recipient: 1, amount: 2, refused: 2.5, review: 3, track: 4, receipt: 5, board: 6 };

/** Preview pacing. The live pay window is one hour; the preview compresses it. */
const PREVIEW = { step: 1600, payout: 2600, settle: 1800, review: 4500, payWindow: 14_000 } as const;

export interface Journey {
  now: number;
  market: MarketStatus;
  refreshMarket: () => Promise<void>;
  ready: Market | null;
  stale: boolean;
  recipient: Recipient | null;
  setRecipient: (r: Recipient | null) => void;
  usdc: number;
  setUsdc: (n: number) => void;
  minimumMinor: bigint;
  setMinimumMinor: (n: bigint) => void;
  limitBps: number;
  setLimitBps: (n: number) => void;
  quote: Quote | null;
  quoting: boolean;
  requestQuote: () => void;
  assessment: Assessment | null;
  scenario: Scenario;
  setScenario: (s: Scenario) => void;
  approve: () => Promise<"ok" | "expired" | "refused">;
  transfer: Transfer | null;
  familyConfirm: (deliveredMinor: bigint) => void;
  finishOptimistically: () => void;
  reclaim: () => void;
  receipts: ReceiptView[];
  receipt: ReceiptView | null;
  openReceipt: (id: string) => void;
  sendAgain: () => void;
  go: (s: Scene) => void;
}

function readHash(): Scene {
  const h = typeof window === "undefined" ? "" : window.location.hash.slice(1);
  return (Object.keys(ORDER) as Scene[]).includes(h as Scene) ? (h as Scene) : "home";
}

export function Experience() {
  const { status: market, refresh: refreshMarket } = useMarket();
  const now = useNow(500);
  const [scene, setScene] = useState<Scene>("home");
  const [direction, setDirection] = useState(1);
  const [theme, setTheme] = useState<"light" | "dark">("light");

  const [recipient, setRecipient] = useState<Recipient | null>(null);
  const [usdc, setUsdcRaw] = useState(100);
  const [minimumMinor, setMinimumMinorRaw] = useState(0n);
  const [limitBps, setLimitBps] = useState(100);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [scenario, setScenario] = useState<Scenario>("on-time");
  const [transfer, setTransfer] = useState<Transfer | null>(null);
  const [receipts, setReceipts] = useState<ReceiptView[]>([]);
  const [receiptId, setReceiptId] = useState<string | null>(null);
  const [reached, setReached] = useState(0);
  const sceneRoot = useRef<HTMLDivElement>(null);

  const ready = market.kind === "ready" ? market.market : market.kind === "error" ? market.last : null;
  const stale = ready ? now / 1000 - ready.timestamp > LIMITS.maxOracleAgeSecs : false;

  const assessment = useMemo(() => {
    if (!ready || !quote || usdc <= 0) return null;
    return assess({
      usdc: usdcToStroops(usdc),
      price: ready.price,
      decimals: ready.decimals,
      minor: 2,
      candidateMinor: quote.quotedMinor,
      maxSpreadBps: limitBps,
      minimumMinor,
    });
  }, [ready, quote, usdc, limitBps, minimumMinor]);

  // Theme: follow the system until the user picks.
  useEffect(() => {
    const saved = localStorage.getItem("theme");
    const t = saved === "dark" || saved === "light" ? saved : matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    setTheme(t);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  // Guards: a scene is only reachable when its data exists.
  const allowed = useCallback(
    (s: Scene): boolean => {
      switch (s) {
        case "amount":
          return recipient !== null;
        case "review":
          return recipient !== null && quote !== null && assessment !== null && assessment.verdict !== "beyond";
        case "refused":
          return recipient !== null && (stale || assessment?.verdict === "beyond");
        case "track":
          return transfer !== null;
        case "receipt":
          return receiptId !== null;
        default:
          return true;
      }
    },
    [recipient, quote, assessment, stale, transfer, receiptId],
  );

  const sceneRef = useRef<Scene>("home");
  const show = useCallback(
    (s: Scene, push: boolean) => {
      setDirection(ORDER[s] >= ORDER[sceneRef.current] ? 1 : -1);
      sceneRef.current = s;
      setScene(s);
      const fi = FLOW.indexOf(s as (typeof FLOW)[number]);
      if (fi >= 0) setReached((r) => Math.max(r, fi));
      if (push && window.location.hash.slice(1) !== s) history.pushState({ scene: s }, "", `#${s}`);
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
    [],
  );

  const allowedRef = useRef(allowed);
  allowedRef.current = allowed;
  const go = useCallback((s: Scene) => show(allowedRef.current(s) ? s : "home", true), [show]);

  useEffect(() => {
    const initial = readHash();
    if (initial !== "home" && initial !== "recipient" && initial !== "board") history.replaceState(null, "", "#");
    else show(initial, false);
    const onPop = () => {
      const s = readHash();
      show(allowedRef.current(s) ? s : "home", false);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [show]);

  // Move focus to the new scene's heading for keyboard and screen reader users.
  useEffect(() => {
    const t = setTimeout(() => sceneRoot.current?.querySelector<HTMLElement>(`[data-scene="${scene}"] h1, [data-scene="${scene}"] h2`)?.focus({ preventScroll: true }), 450);
    return () => clearTimeout(t);
  }, [scene]);

  // Quotes: debounce input, then fetch a fresh preview offer.
  const quoteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestQuote = useCallback(() => {
    if (!ready || usdc <= 0 || usdc > LIMITS.maxUsdc) return;
    setQuoting(true);
    if (quoteTimer.current) clearTimeout(quoteTimer.current);
    quoteTimer.current = setTimeout(() => {
      setQuote(previewQuote(usdc, ready, Date.now(), LIMITS.quoteTtlSecs));
      setQuoting(false);
    }, 650);
  }, [ready, usdc]);

  const setUsdc = useCallback((n: number) => {
    setUsdcRaw(n);
    setQuote(null);
  }, []);
  const setMinimumMinor = useCallback((n: bigint) => setMinimumMinorRaw(n), []);

  useEffect(() => {
    if (scene !== "amount" || !ready || quote || usdc <= 0 || usdc > LIMITS.maxUsdc) return;
    const t = setTimeout(requestQuote, 400);
    return () => clearTimeout(t);
  }, [scene, ready, quote, usdc, requestQuote]);

  // Transfer engine (preview): advance through the on-chain states.
  const advance = useCallback((state: TransferState, patch: Partial<Transfer> = {}) => {
    setTransfer((t) => (t ? { ...t, ...patch, state, at: { ...t.at, [state]: Date.now() } } : t));
  }, []);

  const closeWith = useCallback((t: Transfer) => {
    const r = receiptOf(t, Date.now());
    setReceipts((rs) => (rs.some((x) => x.id === r.id) ? rs : [r, ...rs]));
    setReceiptId(r.id);
  }, []);

  useEffect(() => {
    if (!transfer) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const { state, scenario: sc } = transfer;
    if (state === "Opened") timer = setTimeout(() => advance("EscrowReady"), PREVIEW.step);
    if (state === "EscrowReady") timer = setTimeout(() => advance("Funded", { payWindowEndsAt: Date.now() + PREVIEW.payWindow }), PREVIEW.step);
    if (state === "Funded" && sc === "on-time") timer = setTimeout(() => advance("Paid", { paidMinor: transfer.quotedMinor }), PREVIEW.payout);
    if (state === "Delivered") timer = setTimeout(() => advance("Finalized", { basis: "Recipient" }), PREVIEW.settle);
    if (state === "Disputed") {
      timer = setTimeout(() => {
        const gap = transfer.quotedMinor - (transfer.deliveredMinor ?? 0n);
        const compensation = Math.round((Number(gap) / Number(transfer.marketMinor)) * transfer.usdc * 100) / 100;
        advance("Resolved", { basis: "Arbiter", compensationUsdc: compensation });
      }, PREVIEW.review);
    }
    if (state === "Finalized" || state === "Resolved" || state === "Refunded") closeWith(transfer);
    return () => clearTimeout(timer);
  }, [transfer, advance, closeWith]);

  const approve = useCallback(async (): Promise<"ok" | "expired" | "refused"> => {
    if (!quote || !recipient || !ready || !assessment) return "expired";
    if (Date.now() >= quote.expiresAt) return "expired";
    if (stale || assessment.verdict === "beyond") return "refused";
    await new Promise((r) => setTimeout(r, 1400));
    const t: Transfer = {
      id: newId(),
      recipient,
      usdc,
      limitBps,
      minimumMinor,
      marketMinor: assessment.marketMinor,
      quotedMinor: quote.quotedMinor,
      floorMinor: assessment.floorMinor,
      spreadOpenBps: assessment.spread,
      scenario,
      state: "Opened",
      at: { Opened: Date.now() },
      payWindowEndsAt: Date.now() + LIMITS.payWindowSecs * 1000,
      paidMinor: null,
      deliveredMinor: null,
      basis: null,
      compensationUsdc: null,
    };
    setTransfer(t);
    setReceiptId(null);
    show("track", true);
    return "ok";
  }, [quote, recipient, ready, assessment, stale, usdc, limitBps, minimumMinor, scenario, show]);

  const familyConfirm = useCallback(
    (deliveredMinor: bigint) => {
      if (!transfer || transfer.state !== "Paid") return;
      advance(deliveredMinor >= transfer.floorMinor ? "Delivered" : "Disputed", { deliveredMinor });
    },
    [transfer, advance],
  );

  const finishOptimistically = useCallback(() => {
    if (!transfer || transfer.state !== "Paid") return;
    advance("Finalized", { basis: "Optimistic", deliveredMinor: transfer.paidMinor });
  }, [transfer, advance]);

  const reclaim = useCallback(() => {
    if (!transfer || transfer.state !== "Funded" || Date.now() < transfer.payWindowEndsAt) return;
    advance("Refunded");
  }, [transfer, advance]);

  const sendAgain = useCallback(() => {
    setTransfer(null);
    setQuote(null);
    setScenario("on-time");
    show("amount", true);
  }, [show]);

  const openReceipt = useCallback(
    (id: string) => {
      setReceiptId(id);
      show("receipt", true);
    },
    [show],
  );

  const receipt = receipts.find((r) => r.id === receiptId) ?? null;

  const j: Journey = {
    now,
    market,
    refreshMarket,
    ready,
    stale,
    recipient,
    setRecipient,
    usdc,
    setUsdc,
    minimumMinor,
    setMinimumMinor,
    limitBps,
    setLimitBps,
    quote,
    quoting,
    requestQuote,
    assessment,
    scenario,
    setScenario,
    approve,
    transfer,
    familyConfirm,
    finishOptimistically,
    reclaim,
    receipts,
    receipt,
    openReceipt,
    sendAgain,
    go,
  };

  const mood: Mood =
    scene === "refused"
      ? stale
        ? "warm"
        : "alert"
      : scene === "receipt"
        ? "done"
        : scene === "track" && (transfer?.state === "Disputed" || (transfer?.state === "Funded" && now >= transfer.payWindowEndsAt))
          ? "warm"
          : "calm";

  const scenes: Record<Scene, ReactNode> = {
    home: <Home j={j} />,
    recipient: <RecipientScene j={j} />,
    amount: <AmountScene j={j} />,
    refused: <RefusedScene j={j} />,
    review: <ReviewScene j={j} />,
    track: <TrackScene j={j} />,
    receipt: <ReceiptScene j={j} />,
    board: <BoardScene j={j} />,
  };

  return (
    <MotionConfig reducedMotion="user" transition={{ ease: EASE }}>
      <Backdrop mood={mood} />
      <a className="skip" href="#main">
        Skip to content
      </a>
      <TopBar
        scene={scene}
        reached={reached}
        theme={theme}
        onTheme={() =>
          setTheme((t) => {
            const next = t === "dark" ? "light" : "dark";
            localStorage.setItem("theme", next);
            return next;
          })
        }
        onNavigate={go}
      />
      <main id="main" className="stage" ref={sceneRoot}>
        <AnimatePresence mode="popLayout" initial={false} custom={direction}>
          <motion.div
            key={scene}
            data-scene={scene}
            className="scene"
            custom={direction}
            variants={{
              enter: (d: number) => ({ opacity: 0, y: 60 * d, scale: 0.98, filter: "blur(12px)" }),
              center: { opacity: 1, y: 0, scale: 1, filter: "blur(0px)" },
              exit: (d: number) => ({ opacity: 0, y: -40 * d, scale: 1.02, filter: "blur(10px)" }),
            }}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ duration: 0.7, ease: EASE }}
          >
            {scenes[scene]}
          </motion.div>
        </AnimatePresence>
      </main>
    </MotionConfig>
  );
}

