import { NextRequest, NextResponse } from "next/server";
import { HTTPFacilitatorClient, x402ResourceServer } from "@x402/core/server";
import { withX402 } from "@x402/next";
import { ExactStellarScheme } from "@x402/stellar/exact/server";
import deployment from "../../../../../../../deployments/testnet.json";
import { CORRIDOR, LIMITS } from "@/lib/config";
import { readMarket } from "@/lib/oracle";
import { oracleLocalMinor, usdcToStroops } from "@/lib/rate";

export const dynamic = "force-dynamic";

const NETWORK = "stellar:testnet" as const;
const PRICE = "$0.001";
const FACILITATOR_URL = process.env.X402_FACILITATOR_URL ?? "https://www.x402.org/facilitator";
/** Payments settle to the platform account unless overridden; it needs a testnet USDC trustline. */
const PAY_TO = process.env.X402_PAY_TO ?? deployment.accounts.operator;

/**
 * The oracle-bounded quote as a paid, machine-readable API (x402 on Stellar):
 * an agent asks, gets HTTP 402 with the price, pays USDC, and receives the
 * Reflector mid-market amount a Tuladhara transfer is bounded by.
 */
async function quote(request: NextRequest): Promise<NextResponse> {
  const usdc = Number(request.nextUrl.searchParams.get("usdc") ?? "100");
  if (!Number.isFinite(usdc) || usdc < 0.01 || usdc > LIMITS.maxUsdc) {
    return NextResponse.json(
      { error: `usdc must be between 0.01 and ${LIMITS.maxUsdc}` },
      { status: 400 },
    );
  }
  const market = await readMarket();
  if (!market) return NextResponse.json({ error: "oracle unavailable" }, { status: 503 });
  const localMinor = oracleLocalMinor(
    usdcToStroops(usdc),
    BigInt(market.price),
    market.decimals,
    CORRIDOR.minorDecimals,
  );
  return NextResponse.json({
    corridor: `USDC/${CORRIDOR.code}`,
    usdc,
    oracleLocalMinor: localMinor.toString(),
    oracleLocal: Number(localMinor) / 10 ** CORRIDOR.minorDecimals,
    oraclePrice: market.price,
    oracleDecimals: market.decimals,
    oracleTimestamp: market.timestamp,
    oracleAgeSecs: Math.max(0, Math.round(Date.now() / 1000 - market.timestamp)),
    maxOracleAgeSecs: LIMITS.maxOracleAgeSecs,
    source: market.source,
    note: "Mid-market oracle amount. A Tuladhara transfer's spread is bounded against this on-chain.",
  });
}

let handler: ((request: NextRequest) => Promise<Response>) | undefined;

/** Built on first request, so the build and cold imports never reach the facilitator. */
function paid(): (request: NextRequest) => Promise<Response> {
  handler ??= withX402(
    quote,
    {
      accepts: [{ scheme: "exact", price: PRICE, network: NETWORK, payTo: PAY_TO }],
      description: "Oracle-bounded USDC to THB quote (Reflector), settled in USDC on Stellar",
      mimeType: "application/json",
    },
    new x402ResourceServer(new HTTPFacilitatorClient({ url: FACILITATOR_URL })).register(
      NETWORK,
      new ExactStellarScheme(),
    ),
  );
  return handler;
}

export async function GET(request: NextRequest): Promise<Response> {
  return paid()(request);
}
