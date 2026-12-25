// What the operator does with a Sepolia burn hash (POST /api/chain/cctp). Iris, the
// chain and the signer are passed in, so tests can run this without any of them.
// The caller supplies only the hash: the message, amount and recipient are Circle's.

import {
  CCTP,
  cctpToStroops,
  contractCall,
  IrisError,
  TESTNET,
  validateMessage,
  type Attested,
  type Hex,
  type Signer,
} from "@tuladhara/sdk";
import { DEPLOYMENT } from "./chain";
import { LIMITS } from "./config";

export type CctpAnswer =
  | { status: "pending" }
  | {
      status: "done";
      recipient: string;
      /** USDC that arrived, in CCTP's 6 decimals. */
      arrived: string;
      /** null when someone else minted it and Iris has not seen the transaction. */
      mintHash: string | null;
    };

/** A burn the operator will not mint, or cannot right now. */
export class MintRefused extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "MintRefused";
  }
}

export interface MintDeps {
  /** One look at Iris, with a short time limit. */
  attest(burnHash: string): Promise<Attested>;
  isMinted(nonce: Hex): Promise<boolean>;
  /** Throws `MintRefused` when `recipient` cannot be paid. */
  canReceive(recipient: string): Promise<void>;
  mint(message: Hex, attestation: Hex): Promise<string>;
  /** The operator's one-at-a-time lane. */
  serial<T>(fn: () => Promise<T>): Promise<T>;
  /** Mint hashes by nonce, remembered by this server instance. */
  hashes: Map<string, string>;
}

const WAITING = new Set(["not_found", "pending", "timeout"]);

async function lookUp(io: MintDeps, burnHash: string): Promise<Attested | null> {
  try {
    return await io.attest(burnHash);
  } catch (e) {
    if (!(e instanceof IrisError)) throw e;
    // Straight after a burn Iris does not know it yet: that is normal.
    if (WAITING.has(e.problem)) return null;
    throw new MintRefused(503, "Circle's attestation service did not answer properly.");
  }
}

function read(message: Hex) {
  try {
    return validateMessage(message);
  } catch {
    throw new MintRefused(400, "That burn is not a USDC transfer from Sepolia for this app.");
  }
}

export async function mintBurn(burnHash: string, io: MintDeps): Promise<CctpAnswer> {
  const found = await lookUp(io, burnHash);
  if (!found) return { status: "pending" };
  const { nonce, amount, feeExecuted, forwardRecipient } = read(found.message);
  if (cctpToStroops(amount) > BigInt(DEPLOYMENT.params.maxUsdcAmount))
    throw new MintRefused(
      400,
      `That burn is above this app's limit of ${LIMITS.maxUsdc} USDC, so it is not delivered here.`,
    );

  const done = (mintHash: string | null): CctpAnswer => ({
    status: "done",
    recipient: forwardRecipient,
    arrived: (amount - feeExecuted).toString(),
    mintHash,
  });
  const known = () => io.hashes.get(nonce) ?? found.mintTxHash ?? null;
  if (await io.isMinted(nonce)) return done(known());
  await io.canReceive(forwardRecipient);

  return io.serial(async () => {
    // Asked again inside the lane, so two requests do not both pay for one mint.
    if (await io.isMinted(nonce)) return done(known());
    try {
      const hash = await io.mint(found.message, found.attestation);
      if (io.hashes.size >= 1000) io.hashes.clear();
      io.hashes.set(nonce, hash);
      return done(hash);
    } catch (e) {
      // Anyone may mint: if someone else got there first, the transfer is done.
      if (await io.isMinted(nonce).catch(() => false)) return done(known());
      if (e instanceof Error && /attestation expired/.test(e.message))
        throw new MintRefused(
          409,
          "Circle's approval for this transfer has expired and needs renewing. This app cannot renew it yet; keep the Sepolia transaction hash.",
        );
      throw e;
    }
  });
}

/** Most a mint may bid: 1 XLM. They cost about 0.004. */
const MAX_MINT_FEE = 10_000_000n;

/** The operator's signature on a `mint_and_forward` within the fee ceiling, and nothing else. */
export function mintSigner(op: Signer): Signer {
  return {
    address: op.address,
    signTransaction: (envelope, opts) => {
      const { call } = contractCall(TESTNET, envelope);
      if (
        call.contract !== CCTP.stellar.forwarder ||
        call.fn !== "mint_and_forward" ||
        call.sourceAuth ||
        call.authorizers.length > 0 ||
        call.fee > MAX_MINT_FEE
      )
        throw new MintRefused(503, "The operator will not sign this mint.");
      return op.signTransaction(envelope, opts);
    },
  };
}
