import { mapLimit, retryBusy } from "@tuladhara/sdk";
import { tuladhara } from "@/lib/chain";
import type { ChainReceiptWire } from "@/lib/journey";

export const dynamic = "force-dynamic";

let cached: { at: number; body: ChainReceiptWire[] } | null = null;
// A receipt and the terms of its closed payment never change, so each is read from the chain once.
const known = new Map<string, ChainReceiptWire>();

/** Public receipts read from the deployed receipts contract (newest first), joined with each payment's terms. */
export async function GET(): Promise<Response> {
  const now = Date.now();
  if (cached && now - cached.at < 15_000) return Response.json(cached.body);
  try {
    const t = tuladhara();
    const ids = await t.recentReceiptIds(50);
    // A few at a time: the public RPC refuses a burst of reads.
    const body = await mapLimit(ids, 4, async (id): Promise<ChainReceiptWire> => {
      const key = id.toString();
      const hit = known.get(key);
      if (hit) return hit;
      const r = await retryBusy(() => t.receipt(id));
      const p = await retryBusy(() => t.get(id));
      const wire: ChainReceiptWire = {
        id: key,
        usdcStroops: r.usdc_amount.toString(),
        marketMinor: r.oracle_local_open.toString(),
        quotedMinor: r.quoted_local_minor.toString(),
        guaranteedMinor: p.guaranteed_min_local_minor.toString(),
        maxSpreadBps: Number(p.max_spread_bps),
        paidMinor: r.paid_local_minor.toString(),
        deliveredMinor: r.delivered_local_minor.toString(),
        spreadOpenBps: Number(r.spread_open_bps),
        basis: r.basis,
        finalizedAt: Number(r.finalized_at),
        recipient: p.recipient,
        orderId: p.gaian_order_id ?? null,
      };
      known.set(key, wire);
      return wire;
    });
    cached = { at: now, body };
    return Response.json(body);
  } catch (e) {
    console.error("receipts read failed:", e instanceof Error ? e.message : e);
    // An older list is better than none while the RPC is busy.
    if (cached) return Response.json(cached.body);
    return Response.json({ error: "unavailable" }, { status: 503 });
  }
}
