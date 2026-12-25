"use client";

import { useEffect, useState } from "react";
import {
  amountToSend,
  askRoute,
  BurnError,
  clearRecord,
  deadBurns,
  discoverWallets,
  follow,
  forgetDeadBurn,
  isTxHash,
  loadRecord,
  oneBurn,
  parseBridgeAmount,
  quoteFor,
  replacementOf,
  saveRecord,
  storageWorks,
  usdcText,
  type BurnRecord,
  type EthereumWallet,
} from "@/lib/cctp";
import { accountUrl, prepareReceiver, txUrl, wallets } from "@/lib/chain";
import { shortId } from "@/lib/format";
import { savedPasskey } from "@/lib/passkey";
import { CCTP, fetchFastFeeBps } from "@tuladhara/sdk";
import type { Journey } from "../Experience";
import { Button, Icon, SplitHeadline } from "../ui";

/** viem comes with this, so it is only fetched when the scene needs it. */
const ethereum = () => import("@/lib/cctpWallet");

const DEAD =
  "The transfer was cancelled or failed on Sepolia. No USDC moved. You can start it again.";

interface Done {
  burnHash: string;
  destination: string;
  arrived: bigint;
  mintHash: string | null;
}

export function BridgeScene({ j }: { j: Journey }) {
  const [record, setRecord] = useState<BurnRecord | null>(loadRecord);
  const [done, setDone] = useState<Done | null>(null);
  const [step, setStep] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [stopped, setStopped] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [forgetting, setForgetting] = useState(false);
  const [unsure, setUnsure] = useState(false);
  /** Bumped to ask again. */
  const [round, setRound] = useState(0);
  const [found, setFound] = useState<EthereumWallet[]>([]);
  const [amountText, setAmountText] = useState("");
  const [pasted, setPasted] = useState("");
  const [feeBps, setFeeBps] = useState<number | null>(null);
  const [testWallet, setTestWallet] = useState<string | null>(null);

  const destination =
    j.senderWallet === "passkey" && j.passkeyAddress ? j.passkeyAddress : testWallet;
  const amount = parseBridgeAmount(amountText);
  const units = "units" in amount ? amount.units : null;
  const quote = units !== null && feeBps !== null ? quoteFor(units, feeBps) : null;
  const tooSmall = units !== null && feeBps !== null && !quote;
  const amountError = amountText && "error" in amount ? amount.error : null;

  useEffect(() => setTestWallet(wallets().sender.address), []);
  useEffect(() => discoverWallets(setFound), []);
  useEffect(() => {
    fetchFastFeeBps()
      .then(setFeeBps)
      .catch(() => undefined);
  }, []);

  const { syncBridge, unfinishedBridge } = j;
  // A burn started before this scene was last left is saved after it was reopened.
  useEffect(() => {
    if (unfinishedBridge) setRecord((r) => r ?? loadRecord());
  }, [unfinishedBridge]);

  useEffect(() => {
    if (!record) return;
    let live = true;
    setStopped(null);
    void follow(
      record,
      {
        ask: askRoute,
        check: async (hash) => (await ethereum()).checkBurn(hash),
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
        now: Date.now,
      },
      (e) => {
        if (e.kind === "waiting") {
          setNote(e.note);
          setMissing(e.missing);
        } else if (e.kind === "moved") setRecord(e.record);
        else if (e.kind === "stopped") setStopped(e.message);
        else if (e.kind === "dead") {
          setRecord(null);
          setError(DEAD);
          syncBridge();
        } else {
          setRecord(null);
          setDone({
            burnHash: e.record.burnHash,
            destination: e.record.destination!,
            arrived: e.arrived,
            mintHash: e.mintHash,
          });
          syncBridge();
        }
      },
      () => live,
    );
    return () => {
      live = false;
    };
  }, [record, round, syncBridge]);

  const reset = () => {
    setError(null);
    setUnsure(false);
    setMissing(false);
    setForgetting(false);
    setNote(null);
  };

  const start = (wallet: EthereumWallet) =>
    void oneBurn(async () => {
      if (!units || !destination) return;
      reset();
      try {
        const earlier = loadRecord();
        if (earlier) return setRecord(earlier);
        if (!storageWorks())
          throw new BurnError(
            "This browser will not save data, so a transfer could be lost track of. Nothing was sent.",
          );
        setStep("Getting your Stellar wallet ready to receive it");
        await prepareReceiver(destination).catch(() => {
          throw new BurnError(
            "We could not get your Stellar wallet ready. Nothing was sent. Try again.",
          );
        });
        const { burn } = await ethereum();
        const sent = await burn(wallet.provider, units, destination, setStep);
        setRecord(sent.record);
        syncBridge();
        void sent.settled.then(() => setRound((n) => n + 1));
      } catch (e) {
        setError(e instanceof BurnError ? e.message : "That did not work. Nothing was sent.");
        setUnsure(e instanceof BurnError && e.unsure);
      } finally {
        setStep(null);
      }
    }).then((ran) => {
      if (ran === null) setError("A transfer is already under way. Check your Ethereum wallet.");
    });

  /** Follow a transaction the person found in their wallet. */
  const takeHash = async () => {
    const hash = pasted.trim();
    if (!isTxHash(hash))
      return setError("A transaction hash is 0x followed by 64 letters and digits.");
    setError(null);
    setStep("Looking it up on Sepolia");
    try {
      const { lookUpTx } = await ethereum();
      const tx = await lookUpTx(hash);
      if (!tx) return setError("Sepolia has no transaction with that hash.");
      // The route pays whoever the burn names, so only follow one that pays a wallet here.
      const own = [wallets().sender.address, savedPasskey()?.wallet];
      if (tx.burn && !own.includes(tx.burn.recipient))
        return setError(
          "That transfer pays a Stellar wallet that is not in this browser, so it is not followed here.",
        );
      const saved = loadRecord();
      const verdict = saved
        ? replacementOf(saved, tx, CCTP.sepolia.tokenMessenger)
        : tx.burn
          ? "burn"
          : "unrelated";
      if (verdict === "cancelled") {
        forgetDeadBurn(saved!.burnHash);
        setRecord(null);
        setError(DEAD);
        syncBridge();
      } else if (verdict === "burn") {
        const next: BurnRecord = {
          burnHash: hash,
          destination: tx.burn!.recipient,
          amount: tx.burn!.amount.toString(),
          from: tx.from,
          nonce: tx.nonce,
        };
        saveRecord(next);
        reset();
        setPasted("");
        setRecord(next);
        syncBridge();
      } else setError("That transaction is not this transfer.");
    } catch {
      setError("Could not look that up on Sepolia. Try again.");
    } finally {
      setStep(null);
    }
  };

  const forget = () => {
    deadBurns.delete(record!.burnHash);
    clearRecord(record!.burnHash);
    setRecord(null);
    reset();
    syncBridge();
  };

  const useArrived = () => {
    const usdc = amountToSend(done!.arrived);
    if (usdc > 0) j.setUsdc(usdc);
    // Pay from the wallet that received it.
    if (!done!.destination.startsWith("C")) j.chooseSenderWallet("browser");
    else if (savedPasskey()?.wallet === done!.destination) j.chooseSenderWallet("passkey");
    j.go(j.recipient ? "amount" : "recipient");
  };

  const status =
    step ??
    (done
      ? `${usdcText(done.arrived)} USDC arrived in your Stellar wallet.`
      : record && !stopped
        ? "Transfer sent. Waiting for it to arrive on Stellar, usually a minute or two."
        : "");

  const pasteHash = (label: string) => (
    <>
      <label className="field">
        <span className="field__label">{label}</span>
        <span className="field__control">
          <input
            value={pasted}
            spellCheck={false}
            placeholder="0x…"
            onChange={(e) => setPasted(e.target.value)}
          />
        </span>
      </label>
      <div>
        <Button variant="secondary" disabled={!pasted || !!step} onClick={() => void takeHash()}>
          Finish with this hash
        </Button>
      </div>
    </>
  );

  return (
    <section className="panel-scene" aria-labelledby="bridge-title">
      <div className="scene-head">
        <span className="eyebrow">Optional · test USDC from Ethereum</span>
        <SplitHeadline as="h1" id="bridge-title" className="h1" text="Bring USDC from Ethereum" />
        <p className="lede">
          Moves test USDC from Ethereum&rsquo;s Sepolia test network to your Stellar wallet with
          Circle. It usually takes a minute or two.
        </p>
      </div>

      <p role="status">{status}</p>

      {error ? (
        <div className="alert alert--caution" role="alert">
          <Icon name="alert" />
          <p>{error}</p>
        </div>
      ) : null}

      {done ? (
        <div className="card rows">
          <Link k="Sent from Ethereum" href={etherscan(done.burnHash)} v="Sepolia transaction" />
          {done.mintHash ? (
            <Link k="Arrived on Stellar" href={txUrl(done.mintHash)} v="Stellar transaction" />
          ) : (
            <Link
              k="Arrived on Stellar"
              href={accountUrl(done.destination)}
              v="Your Stellar wallet"
            />
          )}
        </div>
      ) : record ? (
        <>
          <div className="card rows">
            {record.amount ? (
              <div className="row">
                <span className="row__k">Sending</span>
                <span className="row__v tabular">{usdcText(BigInt(record.amount))} USDC</span>
              </div>
            ) : null}
            {record.destination ? (
              <div className="row">
                <span className="row__k">To your wallet</span>
                <span className="row__v tabular">{shortId(record.destination)}</span>
              </div>
            ) : null}
            <Link
              k="Sent from Ethereum"
              href={etherscan(record.burnHash)}
              v="Sepolia transaction"
            />
          </div>
          {stopped ? (
            <div className="alert alert--caution" role="alert">
              <Icon name="alert" />
              <p>
                Your USDC has not arrived on Stellar yet. {stopped} The transfer stays saved in this
                browser.
              </p>
            </div>
          ) : note ? (
            <p className="muted small">{note}</p>
          ) : null}
          {stopped ? (
            <div>
              <Button icon="refresh" onClick={() => setRound((n) => n + 1)}>
                Check again
              </Button>
            </div>
          ) : null}
          {missing ? (
            <>
              <p className="muted">
                Sepolia does not show this transaction. If you sped it up or cancelled it in your
                wallet, paste the new hash.
              </p>
              {pasteHash("New transaction hash")}
              {forgetting ? (
                <div className="alert alert--danger">
                  <Icon name="alert" />
                  <p>
                    Forget it only if your wallet shows it never happened. Keep the hash{" "}
                    <span className="tabular">{record.burnHash}</span>.{" "}
                    <button type="button" className="link" onClick={forget}>
                      Yes, forget it
                    </button>{" "}
                    <button type="button" className="link" onClick={() => setForgetting(false)}>
                      Keep it
                    </button>
                  </p>
                </div>
              ) : (
                <button type="button" className="link" onClick={() => setForgetting(true)}>
                  Forget this transfer
                </button>
              )}
            </>
          ) : null}
        </>
      ) : (
        <>
          <label className="field field--amount">
            <span className="field__label">Amount from Sepolia</span>
            <span className="field__control">
              <input
                inputMode="decimal"
                value={amountText}
                disabled={!!step}
                onChange={(e) => setAmountText(e.target.value)}
                aria-invalid={!!amountError || tooSmall}
                aria-describedby="bridge-amount-help"
              />
              <span className="field__unit">USDC</span>
            </span>
            <span
              id="bridge-amount-help"
              className={`field__help ${amountError || tooSmall ? "is-error" : ""}`}
            >
              {amountError ??
                (tooSmall
                  ? "That is too small after Circle’s fee."
                  : quote
                    ? `Circle’s fee is at most ${usdcText(quote.maxFee)} USDC. At least ${usdcText(quote.least)} USDC arrives.`
                    : "Test USDC only. You also need a little Sepolia ETH for gas.")}
            </span>
          </label>
          {destination ? (
            <p className="muted">
              It arrives in your {destination.startsWith("C") ? "passkey wallet" : "test wallet"}{" "}
              <span className="tabular">{shortId(destination)}</span>
              {j.senderWallet === "freighter" ? ", not in Freighter" : ""}.
            </p>
          ) : null}
          {found.length > 0 ? (
            <div className="scene-actions">
              {found.map((w) => (
                <Button
                  key={w.id}
                  icon="arrowRight"
                  loading={!!step}
                  disabled={!units || tooSmall || !destination || !j.chainEnabled}
                  onClick={() => start(w)}
                >
                  Transfer with {w.name}
                </Button>
              ))}
            </div>
          ) : (
            <p className="muted">
              No Ethereum wallet was found in this browser. Add one, such as MetaMask, then reload.
            </p>
          )}
          {!j.chainEnabled ? (
            <p className="muted">{j.chainPaused ?? "Testnet transfers are not available."}</p>
          ) : null}
          {unsure ? (
            pasteHash("Transaction hash from your wallet")
          ) : (
            <details>
              <summary>Already sent a transfer?</summary>
              {pasteHash("Its Sepolia transaction hash")}
            </details>
          )}
        </>
      )}

      <div className="scene-actions">
        <Button
          variant="quiet"
          icon="arrowLeft"
          onClick={() => j.go(j.recipient ? "recipient" : "home")}
        >
          Back
        </Button>
        {done ? (
          <Button size="lg" icon="arrowRight" onClick={useArrived}>
            Continue
          </Button>
        ) : null}
      </div>
    </section>
  );
}

const etherscan = (hash: string) => `https://sepolia.etherscan.io/tx/${hash}`;

function Link({ k, v, href }: { k: string; v: string; href: string }) {
  return (
    <div className="row">
      <span className="row__k">{k}</span>
      <a className="row__v link" href={href} target="_blank" rel="noreferrer">
        {v} <Icon name="external" size={14} />
      </a>
    </div>
  );
}
