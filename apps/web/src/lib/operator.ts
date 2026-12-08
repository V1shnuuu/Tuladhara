import { ContractError, keypairSigner, type Signer } from "@tuladhara/sdk";
import { Keypair } from "@stellar/stellar-sdk";
import { tuladhara, TESTNET } from "./chain";
import { CONTRACTS } from "./config";
import deployment from "../../../../deployments/testnet.json";

// The payout operator runs here, server side, with OPERATOR_SECRET_KEY from
// .env.local. Until the payout partner (Gaian) is connected, "payout" reports
// the quoted amount as paid; every on-chain check (pay window, guarantee,
// spread at payment time) still runs in the contract.

export type OperatorAction = "attach" | "payout" | "finalize";

let signer: Signer | null | undefined;

export function operator(): Signer | null {
  if (signer !== undefined) return signer;
  const secret = process.env.OPERATOR_SECRET_KEY;
  if (!secret) return (signer = null);
  const kp = Keypair.fromSecret(secret);
  if (kp.publicKey() !== deployment.accounts.operator)
    throw new Error("OPERATOR_SECRET_KEY is not the deployed operator account");
  return (signer = keypairSigner(kp, TESTNET.passphrase));
}

export function operatorStatus(): { enabled: boolean; operator: string; remittance: string } {
  return {
    enabled: operator() !== null,
    operator: deployment.accounts.operator,
    remittance: CONTRACTS.remittance,
  };
}

export interface ActionResult {
  hash: string;
  state: string;
  escrow?: string | undefined;
  paidMinor?: string | undefined;
}

export async function runOperator(action: OperatorAction, id: bigint): Promise<ActionResult> {
  const op = operator();
  if (!op) throw new Error("operator not configured");
  const t = tuladhara();
  switch (action) {
    case "attach": {
      const r = await t.attachEscrow(op, id);
      return { hash: r.hash, state: "EscrowReady", escrow: r.value };
    }
    case "payout": {
      const before = await t.get(id);
      if (before.state !== "Funded")
        throw new ContractError(301, "BadState", "This payment is not waiting for a payout.");
      const r = await t.markPaid(op, id, `preview-${id}-${Date.now()}`, before.quoted_local_minor);
      return { hash: r.hash, state: "Paid", paidMinor: before.quoted_local_minor.toString() };
    }
    case "finalize": {
      const r = await t.finalize(op, id);
      return { hash: r.hash, state: "Finalized" };
    }
  }
}
