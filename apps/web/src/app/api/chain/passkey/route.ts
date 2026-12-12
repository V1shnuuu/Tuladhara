import { ContractError } from "@tuladhara/sdk";
import { clientKey, sameOrigin } from "@/lib/guard";
import { everyone, perClient } from "@/lib/limits";
import { passkeyCall, passkeyDeploy, passkeyTopUp, Refused } from "@/lib/operator";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Passkey wallets (ADR-007): deploy one for a passkey ("wallet"), top it up
// with test USDC ("topup"), and submit the remittance calls it signs ("call"),
// the operator paying every fee.

type Body =
  | { kind: "wallet"; publicKey: string }
  | { kind: "topup"; wallet: string; usdc: string }
  | { kind: "call"; xdr: string };

function parse(raw: unknown): Body | null {
  const b = raw as Record<string, unknown> | null;
  if (!b || typeof b !== "object") return null;
  const str = (k: string, max: number) =>
    typeof b[k] === "string" && (b[k] as string).length <= max;
  if (b.kind === "wallet" && str("publicKey", 130))
    return { kind: "wallet", publicKey: b.publicKey as string };
  if (b.kind === "topup" && str("wallet", 56) && str("usdc", 20))
    return { kind: "topup", wallet: b.wallet as string, usdc: b.usdc as string };
  if (b.kind === "call" && str("xdr", 16_000)) return { kind: "call", xdr: b.xdr as string };
  return null;
}

function refuse(status: number, error: string, retryAfterMs?: number): Response {
  const init: ResponseInit = { status };
  if (retryAfterMs) init.headers = { "retry-after": String(Math.ceil(retryAfterMs / 1000)) };
  return Response.json({ error }, init);
}

export async function POST(req: Request): Promise<Response> {
  if (!sameOrigin(req.headers)) return refuse(403, "Requests must come from this site.");
  let body: Body | null = null;
  try {
    body = parse(await req.json());
  } catch {
    // fall through
  }
  if (!body)
    return refuse(
      400,
      "Expected { kind: wallet, publicKey } | { kind: topup, wallet, usdc } | { kind: call, xdr }.",
    );

  const wait = perClient.take(clientKey(req.headers));
  if (wait) return refuse(429, "Too many steps in a minute. Wait a moment and try again.", wait);
  const waitAll = everyone.take("all");
  if (waitAll)
    return refuse(
      429,
      "The testnet operator is busy. Try again later, or use the instant preview.",
      waitAll,
    );

  try {
    switch (body.kind) {
      case "wallet":
        return Response.json(await passkeyDeploy(body.publicKey));
      case "topup":
        return Response.json(await passkeyTopUp(body.wallet, body.usdc));
      case "call":
        return Response.json(await passkeyCall(body.xdr));
    }
  } catch (e) {
    if (e instanceof Refused)
      return e.retry
        ? Response.json({ error: e.message, retry: true }, { status: e.status })
        : refuse(e.status, e.message);
    if (e instanceof ContractError)
      return Response.json({ error: e.message, code: e.code }, { status: 409 });
    console.error(`passkey ${body.kind} failed:`, e instanceof Error ? e.message : e);
    return refuse(503, "The network did not accept this step. Try again.");
  }
}
