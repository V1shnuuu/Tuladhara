import { operatorStatus } from "@/lib/operator";

export const dynamic = "force-dynamic";

/** Whether real testnet transfers can run here, and if not, why. */
export async function GET(): Promise<Response> {
  return Response.json(await operatorStatus());
}
