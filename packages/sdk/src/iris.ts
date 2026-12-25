// Circle's attestation service (Iris), sandbox only.
//   https://developers.circle.com/api-reference/cctp/all/get-messages-v2
//   https://developers.circle.com/api-reference/cctp/all/get-burn-usdc-fees

import { CCTP, type Hex } from "./cctp.js";

export type IrisProblem = "not_found" | "pending" | "timeout" | "http" | "bad_response";

export class IrisError extends Error {
  constructor(
    readonly problem: IrisProblem,
    message: string,
  ) {
    super(message);
    this.name = "IrisError";
  }
}

export interface Attested {
  message: Hex;
  attestation: Hex;
  /** Stellar mint transaction, once Iris has seen it. */
  mintTxHash?: string;
}

export interface WaitOptions {
  timeoutMs: number;
  /** Stay well under Iris's 40 requests a second: going over blocks for 5 minutes. */
  pollMs?: number;
}

const REQUEST_MS = 10_000;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isHexBytes = (v: unknown): v is Hex =>
  typeof v === "string" && /^0x(?:[0-9a-fA-F]{2})+$/.test(v);

const bad = (what: string) => new IrisError("bad_response", `unexpected answer from Iris: ${what}`);

async function getJson(
  path: string,
  timeoutMs: number,
): Promise<{ status: number; body: unknown }> {
  const res = await fetch(`${CCTP.irisUrl}${path}`, {
    signal: AbortSignal.timeout(Math.max(1, timeoutMs)),
  });
  const body: unknown = res.ok ? await res.json().catch(() => undefined) : undefined;
  return { status: res.status, body };
}

/** The Fast Transfer fee from Sepolia to Stellar, in basis points. */
export async function fetchFastFeeBps(): Promise<number> {
  const path = `/v2/burn/USDC/fees/${CCTP.sepolia.domain}/${CCTP.stellar.domain}`;
  const { status, body } = await getJson(path, REQUEST_MS).catch(() => {
    throw new IrisError("timeout", "Iris did not answer the fee request");
  });
  if (status !== 200) throw new IrisError("http", `Iris refused the fee request (${status})`);
  if (!Array.isArray(body)) throw bad("the fees are not a list");
  const fast: unknown = body.find((f) => isRecord(f) && f.finalityThreshold === CCTP.fastThreshold);
  const bps = isRecord(fast) ? fast.minimumFee : undefined;
  if (typeof bps !== "number" || !Number.isFinite(bps) || bps < 0) throw bad("no fast fee");
  return bps;
}

function readMessage(body: unknown): Attested | { pending: string } {
  const list = isRecord(body) ? body.messages : undefined;
  if (!Array.isArray(list) || list.length !== 1) throw bad("expected one message for this burn");
  const item: unknown = list[0];
  if (!isRecord(item) || typeof item.status !== "string") throw bad("no status");
  if (item.status !== "complete") {
    const why = typeof item.delayReason === "string" ? `, ${item.delayReason}` : "";
    return { pending: `${item.status}${why}` };
  }
  const { message, attestation, destinationMintTxHash: mint } = item;
  if (!isHexBytes(message) || !isHexBytes(attestation)) throw bad("complete without its bytes");
  return {
    message,
    attestation,
    ...(typeof mint === "string" && /^[0-9a-f]{64}$/i.test(mint) ? { mintTxHash: mint } : {}),
  };
}

type Poll = Attested | { problem: "not_found" | "pending" | "timeout"; detail: string };

async function pollOnce(burnHash: string, timeoutMs: number): Promise<Poll> {
  const path = `/v2/messages/${CCTP.sepolia.domain}?transactionHash=${burnHash}`;
  let res: Awaited<ReturnType<typeof getJson>>;
  try {
    res = await getJson(path, timeoutMs);
  } catch {
    return { problem: "timeout", detail: "no answer" };
  }
  if (res.status === 404) return { problem: "not_found", detail: "" };
  if (res.status >= 500) return { problem: "timeout", detail: `server error ${res.status}` };
  if (res.status !== 200) throw new IrisError("http", `Iris refused the request (${res.status})`);
  const read = readMessage(res.body);
  return "pending" in read ? { problem: "pending", detail: read.pending } : read;
}

const FAILURES = {
  not_found: "Iris knows no burn with this hash (is it a Sepolia CCTP burn?)",
  pending: "the burn is not attested yet",
  timeout: "Iris did not answer in time",
};

/** The message and attestation for a Sepolia burn, polling until `timeoutMs` is up. */
export async function waitForAttestation(
  burnHash: string,
  { timeoutMs, pollMs = 3000 }: WaitOptions,
): Promise<Attested> {
  if (!/^0x[0-9a-fA-F]{64}$/.test(burnHash)) throw new Error("not a transaction hash");
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const left = deadline - Date.now();
    const got = await pollOnce(burnHash, Math.min(REQUEST_MS, left));
    if (!("problem" in got)) return got;
    if (Date.now() + pollMs >= deadline) {
      const detail = got.detail ? ` (${got.detail})` : "";
      throw new IrisError(got.problem, `${FAILURES[got.problem]}${detail}`);
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
}
