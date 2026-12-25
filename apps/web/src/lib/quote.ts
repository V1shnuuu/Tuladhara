// The quote both paid APIs sell: /api/x402/quote and /api/mpp/quote.
// Relative imports, so the unit tests can load it without the "@/" alias.
import { CORRIDOR, LIMITS } from "./config";
import type { MarketReading } from "./oracle";
import { oracleLocalMinor, usdcToStroops } from "./rate";

export const AMOUNT_ERROR = `usdc must be between 0.01 and ${LIMITS.maxUsdc}`;

/** The `usdc` query parameter (100 when absent), or null when it is out of range or not a number. */
export function parseUsdc(param: string | null): number | null {
  const usdc = Number(param ?? "100");
  return Number.isFinite(usdc) && usdc >= 0.01 && usdc <= LIMITS.maxUsdc ? usdc : null;
}

/** The Reflector mid-market amount a Tuladhara transfer of `usdc` is bounded by. */
export function buildQuote(usdc: number, market: MarketReading, now = Date.now()) {
  const localMinor = oracleLocalMinor(
    usdcToStroops(usdc),
    BigInt(market.price),
    market.decimals,
    CORRIDOR.minorDecimals,
  );
  return {
    corridor: `USDC/${CORRIDOR.code}`,
    usdc,
    oracleLocalMinor: localMinor.toString(),
    oracleLocal: Number(localMinor) / 10 ** CORRIDOR.minorDecimals,
    oraclePrice: market.price,
    oracleDecimals: market.decimals,
    oracleTimestamp: market.timestamp,
    oracleAgeSecs: Math.max(0, Math.round(now / 1000 - market.timestamp)),
    maxOracleAgeSecs: LIMITS.maxOracleAgeSecs,
    source: market.source,
    note: "Mid-market oracle amount. A Tuladhara transfer's spread is bounded against this on-chain.",
  };
}
