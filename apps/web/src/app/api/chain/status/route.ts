import { operatorStatus } from "@/lib/operator";

export const dynamic = "force-dynamic";

/** Whether real testnet transfers can run: the operator key is configured on this server. */
export function GET(): Response {
  return Response.json(operatorStatus());
}
