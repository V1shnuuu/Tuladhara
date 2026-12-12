import { ContractError } from "@tuladhara/sdk";
import { clientKey, sameOrigin } from "@/lib/guard";
import { everyone, perClient } from "@/lib/limits";
import { Refused, sponsorAccount, sponsorAttest } from "@/lib/operator";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// The operator sponsors the family: their account's reserve at creation
// ("account"), and the fee for their delivery confirmation ("attest").

function refuse(status: number, error: string, retryAfterMs?: number): Response {
  const init: ResponseInit = { status };
  if (retryAfterMs) init.headers = { "retry-after": String(Math.ceil(retryAfterMs / 1000)) };
  return Response.json({ error }, init);
}

export async function POST(req: Request): Promise<Response> {
  if (!sameOrigin(req.headers)) return refuse(403, "Requests must come from this site.");

  let kind: "account" | "attest";
  let envelope: string;
  try {
    const body = (await req.json()) as { kind?: unknown; xdr?: unknown };
    if (
      (body.kind !== "account" && body.kind !== "attest") ||
      typeof body.xdr !== "string" ||
      body.xdr.length > 8_000
    )
      throw new Error();
    kind = body.kind;
    envelope = body.xdr;
  } catch {
    return refuse(400, 'Expected { kind: account | attest, xdr: "<signed transaction>" }.');
  }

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
    return Response.json(
      kind === "account" ? await sponsorAccount(envelope) : await sponsorAttest(envelope),
    );
  } catch (e) {
    if (e instanceof Refused)
      return e.retry
        ? Response.json({ error: e.message, retry: true }, { status: e.status })
        : refuse(e.status, e.message);
    if (e instanceof ContractError)
      return Response.json({ error: e.message, code: e.code }, { status: 409 });
    console.error(`sponsor ${kind} failed:`, e instanceof Error ? e.message : e);
    return refuse(503, "The network did not accept this step. Try again.");
  }
}
