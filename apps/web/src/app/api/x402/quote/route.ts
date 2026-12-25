import { NextRequest, NextResponse } from "next/server";
import { HTTPFacilitatorClient, x402ResourceServer } from "@x402/core/server";
import { withX402 } from "@x402/next";
import { ExactStellarScheme } from "@x402/stellar/exact/server";
import deployment from "../../../../../../../deployments/testnet.json";
import { readMarket } from "@/lib/oracle";
import { AMOUNT_ERROR, buildQuote, parseUsdc } from "@/lib/quote";

export const dynamic = "force-dynamic";

const NETWORK = "stellar:testnet" as const;
const PRICE = "$0.001";
const FACILITATOR_URL = process.env.X402_FACILITATOR_URL ?? "https://www.x402.org/facilitator";
/** Payments settle to the operator account unless overridden; it needs a testnet USDC trustline. */
const PAY_TO = process.env.X402_PAY_TO ?? deployment.accounts.operator;

/**
 * The oracle-bounded quote as a paid, machine-readable API (x402 on Stellar):
 * an agent asks, gets HTTP 402 with the price, pays USDC, and receives the
 * Reflector mid-market amount a Tuladhara transfer is bounded by.
 */
async function quote(request: NextRequest): Promise<NextResponse> {
  const usdc = parseUsdc(request.nextUrl.searchParams.get("usdc"));
  if (usdc === null) return NextResponse.json({ error: AMOUNT_ERROR }, { status: 400 });
  const market = await readMarket();
  if (!market) return NextResponse.json({ error: "oracle unavailable" }, { status: 503 });
  return NextResponse.json(buildQuote(usdc, market));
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
