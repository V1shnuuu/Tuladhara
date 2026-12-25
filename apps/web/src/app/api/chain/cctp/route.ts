import { clientKey, sameOrigin } from "@/lib/guard";
import { everyone, perClient } from "@/lib/limits";
import { cctpMint, Refused } from "@/lib/operator";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// USDC from Ethereum Sepolia (Circle CCTP): given the burn's transaction hash,
// deliver it on Stellar testnet, the operator paying the fee. Nothing else is
// taken from the caller.

function parse(raw: unknown): string | null {
  const b = raw as Record<string, unknown> | null;
  if (!b || typeof b !== "object" || Object.keys(b).join() !== "burnHash") return null;
  return typeof b.burnHash === "string" && /^0x[0-9a-fA-F]{64}$/.test(b.burnHash)
    ? b.burnHash.toLowerCase()
    : null;
}

function refuse(status: number, error: string, retryAfterMs?: number): Response {
  const init: ResponseInit = { status };
  if (retryAfterMs) init.headers = { "retry-after": String(Math.ceil(retryAfterMs / 1000)) };
  return Response.json({ error }, init);
}

export async function POST(req: Request): Promise<Response> {
  if (!sameOrigin(req.headers)) return refuse(403, "Requests must come from this site.");
  let burnHash: string | null = null;
  try {
    burnHash = parse(await req.json());
  } catch {
    // fall through
  }
  if (!burnHash) return refuse(400, "Expected { burnHash } and nothing else.");

  const wait = perClient.take(clientKey(req.headers));
  if (wait) return refuse(429, "Too many steps in a minute. Wait a moment and try again.", wait);
  const waitAll = everyone.take("all");
  if (waitAll) return refuse(429, "The testnet operator is busy. Try again later.", waitAll);

  try {
    return Response.json(await cctpMint(burnHash));
  } catch (e) {
    if (e instanceof Refused) return refuse(e.status, e.message);
    console.error("cctp mint failed:", e instanceof Error ? e.message : e);
    return refuse(503, "The network did not accept this step. Try again.");
  }
}
