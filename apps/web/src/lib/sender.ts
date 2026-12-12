import type { OpenParams } from "@tuladhara/sdk";
import {
  prepareFamily,
  prepareWallets,
  senderSigner,
  tuladhara,
  wallets,
  type SenderWallet,
} from "./chain";
import {
  passkeyFund,
  passkeyOpen,
  passkeyRefund,
  savedPasskey,
  topUpPasskeyWallet,
} from "./passkey";

/** How the sender signs, whichever wallet they chose: the transfer flow only sees this. */
export interface Sender {
  kind: SenderWallet;
  /** Appended to steps that need the sender's approval. */
  ask: string;
  /** What "prepare" is doing, for the progress line. */
  preparing: string;
  prepare(usdc: number): Promise<void>;
  open(p: OpenParams): Promise<{ hash: string; id: bigint }>;
  fund(id: bigint): Promise<{ hash: string }>;
  refund(id: bigint): Promise<{ hash: string }>;
}

/** The sender for an address recorded on a transfer: passkey wallet (C…), test wallet, or Freighter. */
export function senderFor(address: string): Sender {
  if (address.startsWith("C")) {
    const pk = savedPasskey();
    if (!pk || pk.wallet !== address)
      throw new Error(
        "This payment was opened with a passkey wallet that is not saved in this browser.",
      );
    return {
      kind: "passkey",
      ask: " Approve it with your passkey.",
      preparing: "Preparing your passkey wallet: the operator sends test USDC and pays every fee",
      prepare: async (usdc) => {
        // One after the other: the family's sponsored account is signed with the
        // operator's next sequence number, which a concurrent top-up would take.
        await prepareFamily();
        await topUpPasskeyWallet(pk, usdc);
      },
      open: (p) => passkeyOpen(pk, p),
      fund: (id) => passkeyFund(pk, id),
      refund: (id) => passkeyRefund(pk, id),
    };
  }
  const signer = senderSigner(address);
  const freighter = signer.address !== wallets().sender.address;
  return {
    kind: freighter ? "freighter" : "browser",
    ask: freighter ? " Approve it in Freighter." : "",
    preparing: freighter
      ? "Preparing your Freighter account. Freighter may ask to add USDC and buy test USDC."
      : "Preparing your test wallet",
    prepare: (usdc) => prepareWallets(usdc, signer),
    open: async (p) => {
      const opened = await tuladhara().open(signer, p);
      return { hash: opened.hash, id: opened.value };
    },
    fund: (id) => tuladhara().fund(signer, id),
    refund: (id) => tuladhara().refundUnpaid(signer, id),
  };
}
