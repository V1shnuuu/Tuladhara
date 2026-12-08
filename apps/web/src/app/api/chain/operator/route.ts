import { ContractError } from "@tuladhara/sdk";
import { runOperator, type OperatorAction } from "@/lib/operator";

export const dynamic = "force-dynamic";

const ACTIONS: readonly OperatorAction[] = ["attach", "payout", "finalize"];

export async function POST(req: Request): Promise<Response> {
  let action: OperatorAction;
  let id: bigint;
  try {
    const body = (await req.json()) as { action?: unknown; id?: unknown };
    if (
      !ACTIONS.includes(body.action as OperatorAction) ||
      typeof body.id !== "string" ||
      !/^\d{1,19}$/.test(body.id)
    )
      throw new Error();
    action = body.action as OperatorAction;
    id = BigInt(body.id);
  } catch {
    return Response.json(
      { error: 'Expected { action: attach | payout | finalize, id: "<number>" }.' },
      { status: 400 },
    );
  }
  try {
    return Response.json(await runOperator(action, id));
  } catch (e) {
    if (e instanceof ContractError)
      return Response.json({ error: e.message, code: e.code }, { status: 409 });
    const message = e instanceof Error ? e.message : String(e);
    console.error(`operator ${action} #${id} failed:`, message);
    return Response.json(
      {
        error:
          message === "operator not configured"
            ? "Testnet payouts are not configured on this server."
            : "The network did not accept this step. Try again.",
      },
      { status: 503 },
    );
  }
}
