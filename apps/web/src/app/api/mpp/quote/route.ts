import { createChargeGuard, type ChargeGuard } from "@tuladhara/mpp/server";
import deployment from "../../../../../../../deployments/testnet.json";
import { readMarket } from "@/lib/oracle";
import { AMOUNT_ERROR, buildQuote, parseUsdc } from "@/lib/quote";

export const dynamic = "force-dynamic";

const PRICE = "0.001";
/** Built on the first request and then kept: it remembers which payments were already used. */
let guard: ChargeGuard | undefined;

/**
 * The same quote as /api/x402/quote, sold over the Machine Payments Protocol (MPP) on Stellar: the
 * buyer signs and pays the fee for a USDC transfer, and this server submits it. No facilitator and
 * no server key. Payments settle to the operator account unless MPP_PAY_TO says otherwise.
 *
 * Settling happens before the response goes out and cannot be taken back, so the amount is checked
 * and the oracle is read first: when either fails, nothing is asked for and nothing is submitted.
 */
export async function GET(request: Request): Promise<Response> {
  const secretKey = process.env.MPP_SECRET_KEY ?? "";
  if (secretKey.length < 32) {
    return Response.json(
      { error: "MPP payments are off here: MPP_SECRET_KEY needs at least 32 characters" },
      { status: 503 },
    );
  }
  const usdc = parseUsdc(new URL(request.url).searchParams.get("usdc"));
  if (usdc === null) return Response.json({ error: AMOUNT_ERROR }, { status: 400 });
  guard ??= createChargeGuard({
    recipient: process.env.MPP_PAY_TO || deployment.accounts.operator,
    price: PRICE,
    secretKey,
    description: "Oracle-bounded USDC to THB quote (Reflector), paid in USDC on Stellar",
  });
  return guard(request, async () => {
    const market = await readMarket();
    if (!market) return Response.json({ error: "oracle unavailable" }, { status: 503 });
    return Response.json(buildQuote(usdc, market));
  });
}
