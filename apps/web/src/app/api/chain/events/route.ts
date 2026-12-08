import { recentEvents } from "@/lib/events";

export const dynamic = "force-dynamic";

/** The remittance contract's latest state transitions, newest first, from Soroban RPC. */
export async function GET(): Promise<Response> {
  try {
    return Response.json(await recentEvents());
  } catch (e) {
    console.error("events failed:", e instanceof Error ? e.message : e);
    return Response.json({ error: "Could not read events from Soroban RPC." }, { status: 503 });
  }
}
