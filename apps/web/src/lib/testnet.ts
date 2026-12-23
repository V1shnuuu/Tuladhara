// The testnet steps after a payment is opened, for a first run and for "Try again".
// The chain and server calls are passed in, so tests can run this without either.

import type { RemittanceView } from "@tuladhara/sdk";
import type { callOperator } from "./chain";
import { LIMITS } from "./config";
import { nextStep, syncFromChain, type Transfer, type TransferState } from "./journey";
import type { Sender } from "./sender";

export interface ChainSteps {
  read(id: bigint): Promise<RemittanceView>;
  operator: typeof callOperator;
  sender(address: string): Pick<Sender, "ask" | "fund">;
  progress(text: string): void;
  reach(state: TransferState, hash: string, patch?: Partial<Transfer>): void;
  update(patch: Partial<Transfer>): void;
  /** False once a newer transfer has replaced this one. */
  current(): boolean;
}

/** Run each step that is due, from the transfer's state. Errors are the caller's to show. */
export async function runSteps(t: Transfer, io: ChainSteps): Promise<void> {
  const id = t.chain!.id!;
  let { state, payWindowEndsAt } = t;
  for (;;) {
    switch (nextStep(state, t.scenario, payWindowEndsAt, Date.now())) {
      case "attach": {
        io.progress("Setting up escrow for this payment");
        const attached = await io.operator("attach", id);
        state = "EscrowReady";
        io.reach(state, attached.hash, {
          chain: { ...t.chain!, id, escrow: attached.escrow ?? null },
        });
        break;
      }
      case "fund": {
        const sender = io.sender(t.chain!.sender);
        io.progress(`Moving your USDC into escrow.${sender.ask}`);
        const funded = await sender.fund(id);
        state = "Funded";
        payWindowEndsAt = Date.now() + LIMITS.payWindowSecs * 1000;
        io.reach(state, funded.hash, { payWindowEndsAt });
        break;
      }
      case "payout": {
        io.progress("The payout partner is paying");
        const paid = await io.operator(
          "payout",
          id,
          t.recipient.qr && t.payoutSalt ? { qr: t.recipient.qr, salt: t.payoutSalt } : undefined,
        );
        state = "Paid";
        io.reach(state, paid.hash, {
          paidMinor: BigInt(paid.paidMinor ?? t.quotedMinor.toString()),
          payoutOrderId: paid.orderId ?? null,
        });
        break;
      }
      case "finalize": {
        io.progress("Releasing escrow and publishing the receipt");
        const done = await io.operator("finalize", id);
        state = "Finalized";
        io.reach(state, done.hash, { basis: "Recipient" });
        break;
      }
      case null:
        return;
    }
  }
}

/** Read the payment from the chain first, so a step whose answer was lost is not run again. */
export async function retryPayment(t: Transfer, io: ChainSteps): Promise<void> {
  io.progress("Checking the payment on Stellar");
  const record = await io.read(t.chain!.id!);
  if (!io.current()) return;
  const patch = syncFromChain(t, record, Date.now());
  io.update(patch);
  await runSteps({ ...t, ...patch }, io);
  io.update({ progress: null });
}

/** Run `fn` unless it is already running for run `my`: a double click lands before React re-renders. */
export async function once(
  lock: { current: number | null },
  my: number,
  fn: () => Promise<void>,
): Promise<void> {
  if (lock.current === my) return;
  lock.current = my;
  try {
    await fn();
  } finally {
    if (lock.current === my) lock.current = null;
  }
}
