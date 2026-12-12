import { ContractError } from "@tuladhara/sdk";
import { clientKey, sameOrigin } from "@/lib/guard";
import { everyone, perClient } from "@/lib/limits";
import { Refused, runOperator, type OperatorAction } from "@/lib/operator";
import { parsePayoutProof, type PayoutProof } from "@/lib/qrCommit";

export const dynamic = "force-dynamic";
// Each step simulates, submits and waits for the ledger: usually 5-10 s.
export const maxDuration = 60;

const ACTIONS: readonly OperatorAction[] = ["attach", "payout", "finalize"];

function refuse(status: number, error: string, retryAfterMs?: number): Response {
  const init: ResponseInit = { status };
  if (retryAfterMs) init.headers = { "retry-after": String(Math.ceil(retryAfterMs / 1000)) };
  return Response.json({ error }, init);
}

export async function POST(req: Request): Promise<Response> {
  if (!sameOrigin(req.headers)) return refuse(403, "Requests must come from this site.");

  let action: OperatorAction;
  let id: bigint;
  let proof: PayoutProof | null;
  try {
    const body = (await req.json()) as { action?: unknown; id?: unknown; proof?: unknown };
    if (
      !ACTIONS.includes(body.action as OperatorAction) ||
      typeof body.id !== "string" ||
      !/^\d{1,19}$/.test(body.id)
    )
      throw new Error();
    action = body.action as OperatorAction;
    id = BigInt(body.id);
    const parsed = parsePayoutProof(body);
    if (parsed === "invalid") throw new Error();
    proof = parsed;
  } catch {
    return refuse(400, 'Expected { action: attach | payout | finalize, id: "<number>" }.');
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
    return Response.json(await runOperator(action, id, proof));
  } catch (e) {
    if (e instanceof Refused) return refuse(e.status, e.message);
    if (e instanceof ContractError)
      return Response.json({ error: e.message, code: e.code }, { status: 409 });
    console.error(`operator ${action} #${id} failed:`, e instanceof Error ? e.message : e);
    return refuse(503, "The network did not accept this step. Try again.");
  }
}
