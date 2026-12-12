import { tuladhara } from "@/lib/chain";
import type { ChainReceiptWire } from "@/lib/journey";

export const dynamic = "force-dynamic";

let cached: { at: number; body: ChainReceiptWire[] } | null = null;

/** Public receipts read from the deployed receipts contract (newest first), joined with each payment's terms. */
export async function GET(): Promise<Response> {
  const now = Date.now();
  if (cached && now - cached.at < 15_000) return Response.json(cached.body);
  try {
    const t = tuladhara();
    const receipts = await t.recentReceipts(50);
    const body = await Promise.all(
      receipts.map(async (r): Promise<ChainReceiptWire> => {
        const p = await t.get(r.id);
        return {
          id: r.id.toString(),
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
      }),
    );
    cached = { at: now, body };
    return Response.json(body);
  } catch (e) {
    console.error("receipts read failed:", e instanceof Error ? e.message : e);
    return Response.json({ error: "unavailable" }, { status: 503 });
  }
}
