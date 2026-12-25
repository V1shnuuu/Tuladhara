import { clientKey, sameOrigin } from "@/lib/guard";
import { everyone, perClient } from "@/lib/limits";
import { proveOnEthereum, Refused } from "@/lib/operator";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Prove a receipt on Ethereum Sepolia: given its number, pay Axelar to carry it there, unless it is
// there or on its way. Nothing else is taken from the caller. The page reads Sepolia and Axelarscan
// itself to follow progress, so watching a proof costs this server nothing.

const MAX_U64 = 2n ** 64n - 1n;

function parse(raw: unknown): bigint | null {
  const b = raw as Record<string, unknown> | null;
  if (!b || typeof b !== "object" || Object.keys(b).join() !== "id") return null;
  if (typeof b.id !== "string" || !/^[1-9]\d{0,19}$/.test(b.id)) return null;
  const id = BigInt(b.id);
  return id <= MAX_U64 ? id : null;
}

function refuse(status: number, error: string, retryAfterMs?: number): Response {
  const init: ResponseInit = { status };
  if (retryAfterMs) init.headers = { "retry-after": String(Math.ceil(retryAfterMs / 1000)) };
  return Response.json({ error }, init);
}

export async function POST(req: Request): Promise<Response> {
  if (!sameOrigin(req.headers)) return refuse(403, "Requests must come from this site.");
  let id: bigint | null = null;
  try {
    id = parse(await req.json());
  } catch {
    // fall through
  }
  if (id === null) return refuse(400, "Expected { id } and nothing else.");

  const wait = perClient.take(clientKey(req.headers));
  if (wait) return refuse(429, "Too many steps in a minute. Wait a moment and try again.", wait);
  const waitAll = everyone.take("all");
  if (waitAll) return refuse(429, "The testnet operator is busy. Try again later.", waitAll);

  try {
    return Response.json(await proveOnEthereum(id));
  } catch (e) {
    if (e instanceof Refused) return refuse(e.status, e.message);
    console.error("receipt proof failed:", e instanceof Error ? e.message : e);
    return refuse(503, "The network did not accept this step. Try again.");
  }
}
