import { balances, ContractError, keypairSigner, type Signer } from "@tuladhara/sdk";
import { Keypair } from "@stellar/stellar-sdk";
import { DEPLOYMENT, tuladhara, TESTNET } from "./chain";
import { CONTRACTS } from "./config";
import { freshEnough } from "./guard";

// The payout operator runs here, server side, with OPERATOR_SECRET_KEY from
// .env.local. Until the payout partner (Gaian) is connected, "payout" reports
// the quoted amount as paid; every on-chain check (pay window, guarantee,
// spread at payment time) still runs in the contract.

export type OperatorAction = "attach" | "payout" | "finalize";

/** A request the operator declines before touching the network. */
export class Refused extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "Refused";
  }
}

let signer: Signer | null | undefined;

export function operator(): Signer | null {
  if (signer !== undefined) return signer;
  const secret = process.env.OPERATOR_SECRET_KEY;
  if (!secret) return (signer = null);
  const kp = Keypair.fromSecret(secret);
  if (kp.publicKey() !== DEPLOYMENT.accounts.operator)
    throw new Error("OPERATOR_SECRET_KEY is not the deployed operator account");
  return (signer = keypairSigner(kp, TESTNET.passphrase));
}

/** Below this many XLM the operator stops taking new work instead of failing mid-transfer. */
function minXlm(): bigint {
  const v = Number(process.env.OPERATOR_MIN_XLM ?? "100");
  return BigInt(Math.max(0, Math.floor(Number.isFinite(v) ? v : 100))) * 10_000_000n;
}

let fuel: { at: number; xlm: bigint } | null = null;

async function operatorXlm(): Promise<bigint> {
  if (fuel && Date.now() - fuel.at < 60_000) return fuel.xlm;
  const { xlm } = await balances(TESTNET, DEPLOYMENT, DEPLOYMENT.accounts.operator);
  fuel = { at: Date.now(), xlm };
  return xlm;
}

export interface OperatorStatus {
  enabled: boolean;
  /** Why testnet transfers are paused, if they are. */
  paused: string | null;
  operator: string;
  remittance: string;
}

export async function operatorStatus(): Promise<OperatorStatus> {
  const base = { operator: DEPLOYMENT.accounts.operator, remittance: CONTRACTS.remittance };
  if (operator() === null)
    return {
      ...base,
      enabled: false,
      paused: "Testnet payouts are not configured on this server.",
    };
  try {
    if ((await operatorXlm()) < minXlm())
      return {
        ...base,
        enabled: false,
        paused: "The testnet operator is out of fees. Try the instant preview.",
      };
  } catch {
    // Horizon unreachable: report enabled and let each step fail on its own.
  }
  return { ...base, enabled: true, paused: null };
}

export interface ActionResult {
  hash: string;
  state: string;
  escrow?: string | undefined;
  paidMinor?: string | undefined;
}

export async function runOperator(action: OperatorAction, id: bigint): Promise<ActionResult> {
  const op = operator();
  if (!op) throw new Refused(503, "Testnet payouts are not configured on this server.");
  if ((await operatorXlm().catch(() => minXlm())) < minXlm())
    throw new Refused(503, "The testnet operator is out of fees. Try the instant preview.");
  const t = tuladhara();
  const r = await t.get(id);
  switch (action) {
    case "attach": {
      if (r.state !== "Opened")
        throw new ContractError(301, "BadState", "This payment already has an escrow.");
      if (!freshEnough(r.opened_at, Math.floor(Date.now() / 1000)))
        throw new Refused(409, "This payment was opened too long ago. Start a new one.");
      const sent = await t.attachEscrow(op, id);
      fuel = null;
      return { hash: sent.hash, state: "EscrowReady", escrow: sent.value };
    }
    case "payout": {
      if (r.state !== "Funded")
        throw new ContractError(301, "BadState", "This payment is not waiting for a payout.");
      const sent = await t.markPaid(op, id, `preview-${id}-${Date.now()}`, r.quoted_local_minor);
      fuel = null;
      return { hash: sent.hash, state: "Paid", paidMinor: r.quoted_local_minor.toString() };
    }
    case "finalize": {
      if (r.state !== "Delivered")
        throw new ContractError(301, "BadState", "This payment is not waiting to be finalized.");
      const sent = await t.finalize(op, id);
      fuel = null;
      return { hash: sent.hash, state: "Finalized" };
    }
  }
}
