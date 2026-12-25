"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { CORRIDOR } from "@/lib/config";
import { buildPromptPay, countryName, parsePromptPay, type ParseResult } from "@/lib/promptpay";
import type { Journey } from "../Experience";
import { Button, EASE, Icon, SplitHeadline } from "../ui";

interface Detector {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}
type DetectorCtor = new (opts: { formats: string[] }) => Detector;

const KIND_LABEL = {
  mobile: "mobile number",
  "national-id": "national ID",
  "e-wallet": "e-wallet",
} as const;

export function RecipientScene({ j }: { j: Journey }) {
  const [code, setCode] = useState("");
  const [result, setResult] = useState<ParseResult | null>(
    j.recipient ? { ok: true, recipient: j.recipient } : null,
  );
  const [scanning, setScanning] = useState(false);
  const [canScan, setCanScan] = useState(false);

  useEffect(() => setCanScan("BarcodeDetector" in window && !!navigator.mediaDevices), []);

  const take = (raw: string) => {
    setCode(raw);
    if (!raw.trim()) return setResult(null);
    const r = parsePromptPay(raw);
    setResult(r);
    j.setRecipient(r.ok ? r.recipient : null);
  };

  const parsed = result?.ok ? result.recipient : null;

  return (
    <section className="panel-scene" aria-labelledby="recipient-title">
      <div className="scene-head">
        <span className="eyebrow">Step 1 of 5</span>
        <SplitHeadline
          as="h1"
          id="recipient-title"
          className="h1"
          text={parsed ? "Is this the right person?" : "Who are you sending to?"}
        />
        <p className="lede">
          Ask your family for the PromptPay QR from their banking app. Scan it, or paste the code.
        </p>
      </div>

      <AnimatePresence mode="wait">
        {scanning ? (
          <Scanner
            key="scan"
            onCancel={() => setScanning(false)}
            onRead={(raw) => (setScanning(false), take(raw))}
          />
        ) : parsed ? (
          <motion.div
            key="parsed"
            className="card recipient-card"
            initial={{ opacity: 0, rotateY: -25, x: 40 }}
            animate={{ opacity: 1, rotateY: 0, x: 0 }}
            exit={{ opacity: 0, rotateY: 25, x: -40 }}
            transition={{ duration: 0.6, ease: EASE }}
          >
            <div className="recipient-card__avatar" aria-hidden="true">
              {(parsed.holderName ?? "฿").slice(0, 1)}
            </div>
            <div className="recipient-card__body">
              <p className="recipient-card__name">
                {parsed.holderName ?? "Their bank did not share a name"}
              </p>
              <p className="muted">
                PromptPay · {KIND_LABEL[parsed.kind]} ending{" "}
                <span className="tabular">{parsed.last4}</span>
              </p>
              <p className="muted">
                {CORRIDOR.country} · receives {CORRIDOR.currencyName} ({CORRIDOR.symbol})
              </p>
            </div>
            <motion.span
              className="recipient-card__check"
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              transition={{ delay: 0.4, type: "spring" }}
            >
              <Icon name="check" size={18} />
            </motion.span>
          </motion.div>
        ) : (
          <motion.div
            key="input"
            className="recipient-input"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
          >
            {canScan ? (
              <button type="button" className="scan-tile card" onClick={() => setScanning(true)}>
                <Icon name="qr" size={28} />
                <span>
                  <strong>Scan their QR</strong>
                  <span className="muted">Uses your camera. Nothing is saved.</span>
                </span>
                <Icon name="arrowRight" />
              </button>
            ) : null}
            <label className="field">
              <span className="field__label">
                {canScan ? "Or paste the code" : "Paste the code"}
              </span>
              <span className="field__control">
                <textarea
                  rows={3}
                  value={code}
                  spellCheck={false}
                  placeholder="00020101021129370016A000000677010111…"
                  aria-invalid={result !== null && !result.ok}
                  aria-describedby="code-help"
                  onChange={(e) => take(e.target.value)}
                />
              </span>
              <span id="code-help" className="field__help">
                Countries available now: {CORRIDOR.country}.
              </span>
            </label>
            <button
              type="button"
              className="link"
              onClick={() => take(buildPromptPay("0812345678", "SOMCHAI JAIDEE"))}
            >
              Use a sample PromptPay code
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {result && !result.ok ? (
          <motion.div
            className={`alert alert--${result.error === "invalid" ? "danger" : "caution"}`}
            role="alert"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
          >
            <Icon name="alert" />
            <p>
              {result.error === "invalid"
                ? "This is not a payment QR. Ask your family for the one in their banking app under “Receive”."
                : `We cannot send to ${countryName(result.country ?? "")} yet. You can send to ${CORRIDOR.country} today. Nothing has been charged.`}
            </p>
          </motion.div>
        ) : null}
        {parsed ? (
          <motion.div
            className="alert alert--info"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <Icon name="info" />
            <p>The name comes from their bank. Check it before you continue.</p>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <div className="scene-actions">
        <Button variant="quiet" icon="arrowLeft" onClick={() => j.go("home")}>
          Back
        </Button>
        {parsed ? (
          <Button
            variant="secondary"
            onClick={() => (setResult(null), setCode(""), j.setRecipient(null))}
          >
            Use a different code
          </Button>
        ) : null}
        {parsed && ((j.chainEnabled && j.mode === "testnet") || j.unfinishedBridge) ? (
          <Button variant="secondary" onClick={() => j.go("bridge")}>
            Bring USDC from Ethereum
          </Button>
        ) : null}
        <Button size="lg" icon="arrowRight" disabled={!parsed} onClick={() => j.go("amount")}>
          Continue
        </Button>
      </div>
    </section>
  );
}

function Scanner({ onRead, onCancel }: { onRead: (raw: string) => void; onCancel: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState(false);
  const read = useRef(onRead);
  read.current = onRead;

  useEffect(() => {
    let stream: MediaStream | null = null;
    let raf = 0;
    let stopped = false;
    const Ctor = (window as unknown as { BarcodeDetector: DetectorCtor }).BarcodeDetector;
    const detector = new Ctor({ formats: ["qr_code"] });
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
        });
        if (stopped || !video.current) return;
        video.current.srcObject = stream;
        await video.current.play();
        const tick = async () => {
          if (stopped || !video.current) return;
          const found = await detector.detect(video.current).catch(() => []);
          if (found[0]) return read.current(found[0].rawValue);
          raf = requestAnimationFrame(() => void tick());
        };
        void tick();
      } catch {
        setError(true);
      }
    })();
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return (
    <motion.div
      className="scanner card"
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.95 }}
    >
      {error ? (
        <p>We could not open the camera. Paste the code instead.</p>
      ) : (
        <>
          <div className="scanner__frame">
            <video ref={video} muted playsInline aria-label="Camera preview" />
            <motion.span
              className="scanner__line"
              animate={{ top: ["8%", "92%", "8%"] }}
              transition={{ duration: 2.4, repeat: Infinity, ease: "easeInOut" }}
            />
          </div>
          <p className="muted" role="status">
            Hold steady inside the square. Looking for a payment QR…
          </p>
        </>
      )}
      <Button variant="secondary" onClick={onCancel}>
        Paste the code instead
      </Button>
    </motion.div>
  );
}
