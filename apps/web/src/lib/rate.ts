// Client mirror of the on-chain rate-guard math (contracts/landed_types).
// The oracle quotes USD per one local unit with `decimals` fractional digits.
//   oracle_local_minor = ceil(usdc * 10^(D + m) / (price * 10^7))
//   spread_bps         = ceil((oracle - candidate) * 10_000 / oracle)

export const USDC_DECIMALS = 7;
const BPS = 10_000n;

export function ceilDiv(n: bigint, d: bigint): bigint {
  if (d <= 0n) throw new RangeError("divisor must be positive");
  const q = n / d;
  return n % d !== 0n && n > 0n ? q + 1n : q;
}

export function oracleLocalMinor(
  usdc: bigint,
  price: bigint,
  decimals: number,
  minor: number,
): bigint {
  if (usdc <= 0n || price <= 0n) throw new RangeError("amount and price must be positive");
  return ceilDiv(usdc * 10n ** BigInt(decimals + minor), price * 10n ** BigInt(USDC_DECIMALS));
}

export function spreadBps(oracle: bigint, candidate: bigint): bigint {
  if (oracle <= 0n || candidate < 0n) throw new RangeError("invalid amounts");
  return ceilDiv((oracle - candidate) * BPS, oracle);
}

/** USDC with two decimals (as typed) to 7-decimal stroops. */
export function usdcToStroops(usdc: number): bigint {
  return BigInt(Math.round(usdc * 100)) * 10n ** BigInt(USDC_DECIMALS - 2);
}

/** The Trustless Work escrow keeps 0.3% when it settles a refund (rounded down, as the contract tests do). */
export function escrowFeeStroops(amount: bigint): bigint {
  return (amount * 30n) / 10_000n;
}

/** What a refund of `usdc` returns to the sender, and the escrow fee kept, as numbers for display. */
export function refundOf(usdc: number): { net: number; fee: number } {
  const gross = usdcToStroops(usdc);
  const fee = escrowFeeStroops(gross);
  return { net: Number(gross - fee) / 1e7, fee: Number(fee) / 1e7 };
}

export type Verdict = "within" | "at-limit" | "beyond";

export interface Assessment {
  marketMinor: bigint;
  spread: number;
  floorMinor: bigint;
  verdict: Verdict;
  reason: "spread" | "minimum" | null;
}

/**
 * Assess a candidate payout the way the contract will, plus the
 * "close to limit" band the interface shows before it is too late.
 */
export function assess(input: {
  usdc: bigint;
  price: bigint;
  decimals: number;
  minor: number;
  candidateMinor: bigint;
  maxSpreadBps: number;
  minimumMinor: bigint;
}): Assessment {
  const marketMinor = oracleLocalMinor(input.usdc, input.price, input.decimals, input.minor);
  const spread = Number(spreadBps(marketMinor, input.candidateMinor));
  const byLimit = (marketMinor * (BPS - BigInt(input.maxSpreadBps))) / BPS;
  const floorMinor = byLimit > input.minimumMinor ? byLimit : input.minimumMinor;
  let verdict: Verdict = "within";
  let reason: Assessment["reason"] = null;
  if (spread > input.maxSpreadBps) {
    verdict = "beyond";
    reason = "spread";
  } else if (input.candidateMinor < input.minimumMinor) {
    verdict = "beyond";
    reason = "minimum";
  } else if (
    spread >= input.maxSpreadBps - 10 ||
    input.candidateMinor * 1000n < input.minimumMinor * 1005n
  ) {
    verdict = "at-limit";
  }
  return { marketMinor, spread, floorMinor, verdict, reason };
}
