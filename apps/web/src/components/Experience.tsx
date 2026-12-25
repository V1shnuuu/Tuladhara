"use client";

import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { LIMITS } from "@/lib/config";
import { ContractError } from "@tuladhara/sdk";
import type { ChainEvent } from "@/lib/events";
import { loadRecord } from "@/lib/cctp";
import { newSalt, qrCommitment } from "@/lib/qrCommit";
import {
  callOperator,
  connectFreighter,
  prepareWallets,
  sponsoredAttest,
  tuladhara,
  wallets,
  type SenderWallet,
} from "@/lib/chain";
import {
  createPasskeyWallet,
  passkeyAttest,
  passkeysAvailable,
  savedPasskey,
  type FamilyWallet,
} from "@/lib/passkey";
import { senderFor } from "@/lib/sender";
import {
  chainReceiptId,
  chainReceiptView,
  FLOW,
  mergeReceipts,
  newId,
  previewQuote,
  receiptOf,
  syncFromChain,
  type ChainReceiptWire,
  type Market,
  type Mode,
  type Quote,
  type ReceiptView,
  type Scenario,
  type Scene,
  type Transfer,
  type TransferState,
} from "@/lib/journey";
import { once, retryPayment, runSteps, type ChainSteps } from "@/lib/testnet";
import type { Recipient } from "@/lib/promptpay";
import { assess, usdcToStroops, type Assessment } from "@/lib/rate";
import { useMarket, useNow, type MarketStatus } from "@/lib/useMarket";
import { Backdrop, type Mood } from "./Backdrop";
import { TopBar } from "./TopBar";
import { EASE } from "./ui";
import { Home } from "./scenes/Home";
import { RecipientScene } from "./scenes/Recipient";
import { AmountScene } from "./scenes/Amount";
import { BridgeScene } from "./scenes/Bridge";
import { RefusedScene } from "./scenes/Refused";
import { ReviewScene } from "./scenes/Review";
import { TrackScene } from "./scenes/Track";
import { ReceiptScene } from "./scenes/Receipt";
import { BoardScene } from "./scenes/Board";

const ORDER: Record<Scene, number> = {
  home: 0,
  recipient: 1,
  bridge: 1.5,
  amount: 2,
  refused: 2.5,
  review: 3,
  track: 4,
  receipt: 5,
  board: 6,
};

/** Preview pacing. The live pay window is one hour; the preview compresses it. */
const PREVIEW = {
  step: 1600,
  payout: 2600,
  settle: 1800,
  review: 4500,
  payWindow: 14_000,
} as const;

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
  /** Whether this server can run real testnet transfers (operator configured). */
  chainEnabled: boolean;
  /** Why testnet transfers are unavailable, when they are. */
  chainPaused: string | null;
  mode: Mode;
  setMode: (m: Mode) => void;
  /** Who signs as the sender on testnet: the test wallet in this browser, or Freighter. */
  senderWallet: SenderWallet;
  /** The connected Freighter address, once the sender has connected. */
  freighterAddress: string | null;
  /** The passkey wallet (C…), once created on this device. */
  passkeyAddress: string | null;
  /** Whether this browser and deployment support passkey wallets. */
  passkeys: boolean;
  /** Why connecting a wallet failed, if it did. */
  walletError: string | null;
  connecting: boolean;
  chooseSenderWallet: (w: SenderWallet) => void;
  /** Who confirms delivery on testnet: the family's test wallet, or their passkey wallet. */
  familyWallet: FamilyWallet;
  /** The family's passkey wallet (C…), once created on this device. */
  familyPasskeyAddress: string | null;
  familyError: string | null;
  chooseFamilyWallet: (w: FamilyWallet) => void;
  /** The remittance contract's latest events, newest first, while the board is open. */
  events: ChainEvent[];
  /** Whether the last read of events succeeded. */
  eventsLive: boolean;
  approve: () => Promise<"ok" | "expired" | "refused">;
  transfer: Transfer | null;
  familyConfirm: (deliveredMinor: bigint) => void;
  finishOptimistically: () => void;
  reclaim: () => void;
  /** After a failed testnet step: read the payment from chain, then carry on from there. */
  retry: () => void;
  receipts: ReceiptView[];
  receipt: ReceiptView | null;
  openReceipt: (id: string) => void;
  sendAgain: () => void;
  go: (s: Scene) => void;
  /** A transfer from Ethereum is saved in this browser and not finished. */
  unfinishedBridge: boolean;
  syncBridge: () => void;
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
  const [chainEnabled, setChainEnabled] = useState(false);
  const [chainPaused, setChainPaused] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("preview");
  const [senderWallet, setSenderWallet] = useState<SenderWallet>("browser");
  const [freighterAddress, setFreighterAddress] = useState<string | null>(null);
  const [passkeyAddress, setPasskeyAddress] = useState<string | null>(null);
  const [familyWallet, setFamilyWallet] = useState<FamilyWallet>("browser");
  const [familyPasskeyAddress, setFamilyPasskeyAddress] = useState<string | null>(null);
  const [familyError, setFamilyError] = useState<string | null>(null);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [passkeys, setPasskeys] = useState(false);
  const [unfinishedBridge, setUnfinishedBridge] = useState(false);
  const syncBridge = useCallback(() => setUnfinishedBridge(loadRecord() !== null), []);
  useEffect(syncBridge, [syncBridge]);
  useEffect(() => setPasskeys(passkeysAvailable()), []);
  const [chainReceipts, setChainReceipts] = useState<ReceiptView[]>([]);
  const [events, setEvents] = useState<ChainEvent[]>([]);
  const [eventsLive, setEventsLive] = useState(false);
  /** Bumped whenever a transfer is replaced, so a running testnet sequence stops updating it. */
  const run = useRef(0);
  const [reached, setReached] = useState(0);
  const sceneRoot = useRef<HTMLDivElement>(null);

  const ready =
    market.kind === "ready" ? market.market : market.kind === "error" ? market.last : null;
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

  // Theme: bright by default; dark only when the user picks it.
  useEffect(() => {
    const saved = localStorage.getItem("theme");
    setTheme(saved === "dark" ? "dark" : "light");
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  // Real transfers run on testnet when this server has the operator key.
  useEffect(() => {
    void fetch("/api/chain/status", { cache: "no-store" })
      .then((r) =>
        r.ok
          ? (r.json() as Promise<{ enabled: boolean; paused: string | null }>)
          : { enabled: false, paused: null },
      )
      .then((s) => {
        setChainEnabled(s.enabled);
        setChainPaused(s.paused);
        setMode(s.enabled ? "testnet" : "preview");
      })
      .catch(() => undefined);
  }, []);

  const loadChainReceipts = useCallback(async () => {
    try {
      const res = await fetch("/api/chain/receipts", { cache: "no-store" });
      if (res.ok)
        setChainReceipts(((await res.json()) as ChainReceiptWire[]).map(chainReceiptView));
    } catch {
      // The board falls back to this session's receipts.
    }
  }, []);
  useEffect(() => {
    if (scene === "home" || scene === "board") void loadChainReceipts();
  }, [scene, loadChainReceipts]);

  // Live activity on the board: poll the contract's events every 5 s, and
  // reload receipts when a payment closes.
  const lastClose = useRef<string | null>(null);
  useEffect(() => {
    if (scene !== "board") return;
    let stopped = false;
    const read = async () => {
      try {
        const res = await fetch("/api/chain/events", { cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        const list = (await res.json()) as ChainEvent[];
        if (stopped) return;
        setEvents(list);
        setEventsLive(true);
        const close =
          list.find((e) => e.kind === "finalized" || e.kind === "resolved")?.key ?? null;
        if (lastClose.current !== null && close !== lastClose.current) void loadChainReceipts();
        lastClose.current = close;
      } catch {
        if (!stopped) setEventsLive(false);
      }
    };
    void read();
    const poll = setInterval(() => void read(), 5000);
    return () => {
      stopped = true;
      clearInterval(poll);
    };
  }, [scene, loadChainReceipts]);

  // Get the test wallets ready while the sender picks an amount. Not for
  // Freighter: it would open approval prompts the sender did not ask for.
  useEffect(() => {
    if (
      !chainEnabled ||
      mode !== "testnet" ||
      senderWallet !== "browser" ||
      scene !== "amount" ||
      usdc <= 0 ||
      usdc > LIMITS.maxUsdc
    )
      return;
    const t = setTimeout(() => void prepareWallets(usdc).catch(() => undefined), 800);
    return () => clearTimeout(t);
  }, [chainEnabled, mode, senderWallet, scene, usdc]);

  const chooseSenderWallet = useCallback((w: SenderWallet) => {
    setWalletError(null);
    if (w === "browser") {
      setSenderWallet("browser");
      return;
    }
    if (w === "passkey") {
      const saved = savedPasskey();
      if (saved) {
        setPasskeyAddress(saved.wallet);
        setSenderWallet("passkey");
        return;
      }
    }
    setConnecting(true);
    const connect =
      w === "passkey" ? createPasskeyWallet().then((pk) => pk.wallet) : connectFreighter();
    connect
      .then((address) => {
        if (w === "passkey") setPasskeyAddress(address);
        else setFreighterAddress(address);
        setSenderWallet(w);
      })
      .catch((e: unknown) => {
        setWalletError(e instanceof Error ? e.message : "Could not connect this wallet.");
        setSenderWallet("browser");
      })
      .finally(() => setConnecting(false));
  }, []);

  const chooseFamilyWallet = useCallback((w: FamilyWallet) => {
    setFamilyError(null);
    if (w === "browser") {
      setFamilyWallet("browser");
      return;
    }
    const saved = savedPasskey("family");
    if (saved) {
      setFamilyPasskeyAddress(saved.wallet);
      setFamilyWallet("passkey");
      return;
    }
    setConnecting(true);
    createPasskeyWallet("family")
      .then((pk) => {
        setFamilyPasskeyAddress(pk.wallet);
        setFamilyWallet("passkey");
      })
      .catch((e: unknown) => {
        setFamilyError(e instanceof Error ? e.message : "Could not create the family's passkey.");
        setFamilyWallet("browser");
      })
      .finally(() => setConnecting(false));
  }, []);

  // Guards: a scene is only reachable when its data exists.
  const allowed = useCallback(
    (s: Scene): boolean => {
      switch (s) {
        case "bridge":
          return (
            loadRecord() !== null || (recipient !== null && chainEnabled && mode === "testnet")
          );
        case "amount":
          return recipient !== null;
        case "review":
          return (
            recipient !== null &&
            quote !== null &&
            assessment !== null &&
            assessment.verdict !== "beyond"
          );
        case "refused":
          return recipient !== null && (stale || assessment?.verdict === "beyond");
        case "track":
          return transfer !== null;
        case "receipt":
          return (
            receiptId !== null &&
            mergeReceipts(chainReceipts, receipts).some((r) => r.id === receiptId)
          );
        default:
          return true;
      }
    },
    [
      recipient,
      chainEnabled,
      mode,
      quote,
      assessment,
      stale,
      transfer,
      receiptId,
      chainReceipts,
      receipts,
    ],
  );

  const sceneRef = useRef<Scene>("home");
  const show = useCallback((s: Scene, push: boolean) => {
    setDirection(ORDER[s] >= ORDER[sceneRef.current] ? 1 : -1);
    sceneRef.current = s;
    setScene(s);
    const fi = FLOW.indexOf(s as (typeof FLOW)[number]);
    if (fi >= 0) setReached((r) => Math.max(r, fi));
    if (push && window.location.hash.slice(1) !== s) history.pushState({ scene: s }, "", `#${s}`);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const allowedRef = useRef(allowed);
  allowedRef.current = allowed;
  const go = useCallback((s: Scene) => show(allowedRef.current(s) ? s : "home", true), [show]);

  useEffect(() => {
    const initial = readHash();
    const kept = initial === "bridge" && loadRecord() !== null;
    if (initial !== "home" && initial !== "recipient" && initial !== "board" && !kept)
      history.replaceState(null, "", "#");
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
    const t = setTimeout(
      () =>
        sceneRoot.current
          ?.querySelector<HTMLElement>(`[data-scene="${scene}"] h1, [data-scene="${scene}"] h2`)
          ?.focus({ preventScroll: true }),
      450,
    );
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
    if (
      transfer.state === "Finalized" ||
      transfer.state === "Resolved" ||
      transfer.state === "Refunded"
    ) {
      closeWith(transfer);
      if (transfer.mode === "testnet") void loadChainReceipts();
      return;
    }
    if (transfer.mode !== "preview") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const { state, scenario: sc } = transfer;
    if (state === "Opened") timer = setTimeout(() => advance("EscrowReady"), PREVIEW.step);
    if (state === "EscrowReady")
      timer = setTimeout(
        () => advance("Funded", { payWindowEndsAt: Date.now() + PREVIEW.payWindow }),
        PREVIEW.step,
      );
    if (state === "Funded" && sc === "on-time")
      timer = setTimeout(
        () => advance("Paid", { paidMinor: transfer.quotedMinor }),
        PREVIEW.payout,
      );
    if (state === "Delivered")
      timer = setTimeout(() => advance("Finalized", { basis: "Recipient" }), PREVIEW.settle);
    if (state === "Disputed") {
      timer = setTimeout(() => {
        const gap = transfer.quotedMinor - (transfer.deliveredMinor ?? 0n);
        const compensation =
          Math.round((Number(gap) / Number(transfer.marketMinor)) * transfer.usdc * 100) / 100;
        advance("Resolved", { basis: "Arbiter", compensationUsdc: compensation });
      }, PREVIEW.review);
    }
    return () => clearTimeout(timer);
  }, [transfer, advance, closeWith, loadChainReceipts]);

  // ---- testnet engine ------------------------------------------------------

  /** Update the transfer of run `my` only (a newer transfer may have replaced it). */
  const update = useCallback((my: number, fn: (t: Transfer) => Partial<Transfer>) => {
    setTransfer((t) => (t && run.current === my ? { ...t, ...fn(t) } : t));
  }, []);
  const progress = useCallback(
    (my: number, text: string) => update(my, () => ({ progress: text, error: null })),
    [update],
  );
  const reach = useCallback(
    (my: number, state: TransferState, hash: string | null, patch: Partial<Transfer> = {}) =>
      update(my, (t) => ({
        ...patch,
        state,
        progress: null,
        at: { ...t.at, [state]: Date.now() },
        chain:
          t.chain && hash
            ? { ...t.chain, ...(patch.chain ?? {}), txs: { ...t.chain.txs, [state]: hash } }
            : (patch.chain ?? t.chain),
      })),
    [update],
  );
  const fail = useCallback(
    (my: number, e: unknown) => {
      const message =
        e instanceof ContractError
          ? e.message
          : e instanceof Error && e.message && !/^[A-Z]\w+Error\b|simulation|xdr/i.test(e.message)
            ? e.message
            : "The network did not accept this step. Nothing moved that you cannot get back.";
      if (!(e instanceof ContractError)) console.warn("testnet step failed:", e);
      update(my, () => ({ progress: null, error: message }));
    },
    [update],
  );

  const chainSteps = useCallback(
    (my: number): ChainSteps => ({
      read: (id) => tuladhara().get(id),
      operator: callOperator,
      sender: senderFor,
      progress: (text) => progress(my, text),
      reach: (state, hash, patch) => reach(my, state, hash, patch),
      update: (patch) => update(my, () => patch),
      current: () => run.current === my,
    }),
    [progress, reach, update],
  );

  const runTestnet = useCallback(
    async (my: number, t: Transfer, q: Quote) => {
      try {
        const sender = senderFor(t.chain!.sender);
        const { ask } = sender;
        progress(my, sender.preparing);
        await sender.prepare(t.usdc);
        if (Date.now() >= q.expiresAt - 3000)
          throw new Error(
            "The quote expired while your wallet was being prepared. Go back and get a fresh one.",
          );
        progress(my, `Checking the rate and opening the payment on Stellar.${ask}`);
        const opened = await sender.open({
          recipient: t.chain!.recipient,
          usdcStroops: usdcToStroops(t.usdc),
          quotedMinor: t.quotedMinor,
          maxSpreadBps: t.limitBps,
          minimumMinor: t.floorMinor,
          quoteExpiresAt: Math.floor(q.expiresAt / 1000),
          // The ledger holds a salted hash of the recipient's QR, so a payout can only go where the sender chose.
          quoteId:
            t.recipient.qr && t.payoutSalt
              ? await qrCommitment(t.recipient.qr, t.payoutSalt)
              : `preview-${t.id}`,
        });
        const id = opened.id;
        reach(my, "Opened", opened.hash, { id: chainReceiptId(id), chain: { ...t.chain!, id } });
        await runSteps({ ...t, chain: { ...t.chain!, id } }, chainSteps(my));
      } catch (e) {
        fail(my, e);
      }
    },
    [progress, reach, fail, chainSteps],
  );

  // A disputed testnet payment waits for the reviewer (scripts/arbiter.ts).
  useEffect(() => {
    if (transfer?.mode !== "testnet" || transfer.state !== "Disputed" || transfer.chain?.id == null)
      return;
    const id = transfer.chain.id;
    const my = run.current;
    const poll = setInterval(() => {
      void tuladhara()
        .get(id)
        .then((r) => {
          // Refunded: the reviewer said nothing for 7 days and someone returned the funds.
          if (r.state === "Resolved" || r.state === "Refunded")
            update(my, (t) => ({ ...syncFromChain(t, r, Date.now()), error: null }));
        })
        .catch(() => undefined);
    }, 8000);
    return () => clearInterval(poll);
  }, [transfer?.mode, transfer?.state, transfer?.chain?.id, update]);

  const approve = useCallback(async (): Promise<"ok" | "expired" | "refused"> => {
    if (!quote || !recipient || !ready || !assessment) return "expired";
    if (Date.now() >= quote.expiresAt) return "expired";
    if (stale || assessment.verdict === "beyond") return "refused";
    const testnet = mode === "testnet" && chainEnabled;
    if (!testnet) await new Promise((r) => setTimeout(r, 1400));
    const senderAddress =
      senderWallet === "passkey" && passkeyAddress
        ? passkeyAddress
        : senderWallet === "freighter" && freighterAddress
          ? freighterAddress
          : wallets().sender.address;
    const familyAddress =
      familyWallet === "passkey" && familyPasskeyAddress
        ? familyPasskeyAddress
        : wallets().family.address;
    const w = testnet ? { sender: senderAddress, family: familyAddress } : null;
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
      payoutSalt: testnet && recipient.qr ? newSalt() : null,
      payoutOrderId: null,
      deliveredMinor: null,
      basis: null,
      compensationUsdc: null,
      mode: testnet ? "testnet" : "preview",
      chain: w ? { id: null, escrow: null, txs: {}, sender: w.sender, recipient: w.family } : null,
      progress: null,
      error: null,
    };
    if (testnet) t.at = {};
    const my = ++run.current;
    setTransfer(t);
    setReceiptId(null);
    show("track", true);
    if (testnet) void runTestnet(my, t, quote);
    return "ok";
  }, [
    quote,
    recipient,
    ready,
    assessment,
    stale,
    usdc,
    limitBps,
    minimumMinor,
    scenario,
    show,
    mode,
    chainEnabled,
    runTestnet,
    senderWallet,
    freighterAddress,
    passkeyAddress,
    familyWallet,
    familyPasskeyAddress,
  ]);

  const familyConfirm = useCallback(
    (deliveredMinor: bigint) => {
      if (!transfer || transfer.state !== "Paid" || transfer.progress) return;
      // No more than was paid can have arrived.
      if (transfer.paidMinor !== null && deliveredMinor > transfer.paidMinor) return;
      const ok = deliveredMinor >= transfer.floorMinor;
      if (transfer.mode === "preview" || transfer.chain?.id == null) {
        advance(ok ? "Delivered" : "Disputed", { deliveredMinor });
        return;
      }
      const id = transfer.chain.id;
      const named = transfer.chain.recipient;
      const my = run.current;
      void (async () => {
        try {
          const family = named.startsWith("C") ? savedPasskey("family") : null;
          if (named.startsWith("C") && family?.wallet !== named)
            throw new Error(
              "This payment names a family passkey wallet that is not saved in this browser.",
            );
          progress(
            my,
            family
              ? "Your family is confirming with their passkey. The operator pays the fee."
              : "Your family is confirming on Stellar. The operator pays the fee.",
          );
          const attested = family
            ? await passkeyAttest(family, id, deliveredMinor)
            : await sponsoredAttest(id, deliveredMinor);
          reach(my, ok ? "Delivered" : "Disputed", attested.hash, { deliveredMinor });
          if (ok) await runSteps({ ...transfer, state: "Delivered" }, chainSteps(my));
        } catch (e) {
          fail(my, e);
        }
      })();
    },
    [transfer, advance, progress, reach, fail, chainSteps],
  );

  const finishOptimistically = useCallback(() => {
    // On testnet the challenge window is a real 24 hours; finalize_unchallenged runs after it.
    if (!transfer || transfer.state !== "Paid" || transfer.mode !== "preview") return;
    advance("Finalized", { basis: "Optimistic", deliveredMinor: transfer.paidMinor });
  }, [transfer, advance]);

  const reclaim = useCallback(() => {
    if (
      !transfer ||
      transfer.state !== "Funded" ||
      Date.now() < transfer.payWindowEndsAt ||
      transfer.progress
    )
      return;
    if (transfer.mode === "preview" || transfer.chain?.id == null) {
      advance("Refunded");
      return;
    }
    const id = transfer.chain.id;
    const my = run.current;
    void (async () => {
      try {
        const sender = senderFor(transfer.chain!.sender);
        progress(
          my,
          `Returning your USDC from escrow.${sender.kind === "passkey" ? "" : sender.ask}`,
        );
        const r = await sender.refund(id);
        reach(my, "Refunded", r.hash);
      } catch (e) {
        fail(my, e);
      }
    })();
  }, [transfer, advance, progress, reach, fail]);

  const retrying = useRef<number | null>(null);
  const retry = useCallback(() => {
    if (transfer?.mode !== "testnet" || transfer.chain?.id == null || transfer.progress) return;
    const my = run.current;
    void once(retrying, my, () => retryPayment(transfer, chainSteps(my))).catch((e: unknown) =>
      fail(my, e),
    );
  }, [transfer, chainSteps, fail]);

  const sendAgain = useCallback(() => {
    run.current++;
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

  const allReceipts = useMemo(
    () => mergeReceipts(chainReceipts, receipts),
    [chainReceipts, receipts],
  );
  const receipt = allReceipts.find((r) => r.id === receiptId) ?? null;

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
    chainEnabled,
    chainPaused,
    mode,
    setMode,
    senderWallet,
    freighterAddress,
    passkeyAddress,
    passkeys,
    walletError,
    connecting,
    chooseSenderWallet,
    familyWallet,
    familyPasskeyAddress,
    familyError,
    chooseFamilyWallet,
    events,
    eventsLive,
    approve,
    transfer,
    familyConfirm,
    finishOptimistically,
    reclaim,
    retry,
    receipts: allReceipts,
    receipt,
    openReceipt,
    sendAgain,
    go,
    unfinishedBridge,
    syncBridge,
  };

  const mood: Mood =
    scene === "refused"
      ? stale
        ? "warm"
        : "alert"
      : scene === "receipt"
        ? "done"
        : scene === "track" &&
            (transfer?.state === "Disputed" ||
              (transfer?.state === "Funded" && now >= transfer.payWindowEndsAt))
          ? "warm"
          : "calm";

  const scenes: Record<Scene, ReactNode> = {
    home: <Home j={j} />,
    recipient: <RecipientScene j={j} />,
    bridge: <BridgeScene j={j} />,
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
        live={chainEnabled && (transfer?.mode ?? mode) === "testnet"}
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
