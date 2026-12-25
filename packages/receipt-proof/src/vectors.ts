// The receipts behind fixtures/*.hex. The Rust test of contracts/receipt_sender builds the same
// receipts and must produce those bytes, so both sides are held to one encoding.
import { readFileSync } from "node:fs";
import { encodeAbiParameters, stringToHex } from "viem";

export interface Vector {
  id: bigint;
  usdcAmount: bigint;
  marketLocalMinor: bigint;
  quotedLocalMinor: bigint;
  paidLocalMinor: bigint;
  deliveredLocalMinor: bigint;
  spreadOpenBps: bigint;
  spreadPaidBps: bigint;
  basis: number;
  finalizedAt: bigint;
  currency: string;
  orderId: string;
}

const I128_MAX = 2n ** 127n - 1n;
const I128_MIN = -(2n ** 127n);
const U64_MAX = 2n ** 64n - 1n;

export const VECTORS = {
  typical: {
    id: 1n,
    usdcAmount: 500_000_000n,
    marketLocalMinor: 170_276n,
    quotedLocalMinor: 169_250n,
    paidLocalMinor: 169_250n,
    deliveredLocalMinor: 169_250n,
    spreadOpenBps: 61n,
    spreadPaidBps: 61n,
    basis: 0,
    finalizedAt: 1_797_000_000n,
    currency: "THB",
    orderId: "preview-1-1797000000000",
  },
  negative: {
    id: 2n,
    usdcAmount: 100_000_000n,
    marketLocalMinor: 19_804n,
    quotedLocalMinor: 19_900n,
    paidLocalMinor: 19_900n,
    deliveredLocalMinor: 19_900n,
    spreadOpenBps: -48n,
    spreadPaidBps: -48n,
    basis: 1,
    finalizedAt: 1_797_000_001n,
    currency: "MXN",
    orderId: `fystack-${"ab".repeat(32)}`,
  },
  extremes: {
    id: U64_MAX,
    usdcAmount: I128_MAX,
    marketLocalMinor: I128_MIN,
    quotedLocalMinor: I128_MAX,
    paidLocalMinor: I128_MIN,
    deliveredLocalMinor: -1n,
    spreadOpenBps: I128_MIN,
    spreadPaidBps: I128_MAX,
    basis: 2,
    finalizedAt: U64_MAX,
    currency: "ABCDEFGHIJKLMNOPQRSTUVWXYZ012345",
    orderId: "0123456789abcdef0123456789abcdef",
  },
} satisfies Record<string, Vector>;

/** The first 32 bytes of `text`, zero-padded on the right. */
export const word = (text: string) => stringToHex(text.slice(0, 32), { size: 32 });

const int = { type: "int256" } as const;

export function encodePayload(v: Vector, version = 1n): `0x${string}` {
  return encodeAbiParameters(
    [
      { type: "uint256" },
      { type: "uint64" },
      int,
      int,
      int,
      int,
      int,
      int,
      int,
      { type: "uint8" },
      { type: "uint64" },
      { type: "bytes32" },
      { type: "bytes32" },
    ],
    [
      version,
      v.id,
      v.usdcAmount,
      v.marketLocalMinor,
      v.quotedLocalMinor,
      v.paidLocalMinor,
      v.deliveredLocalMinor,
      v.spreadOpenBps,
      v.spreadPaidBps,
      v.basis,
      v.finalizedAt,
      word(v.currency),
      word(v.orderId),
    ],
  );
}

export const golden = (name: keyof typeof VECTORS) =>
  readFileSync(new URL(`../fixtures/${name}.hex`, import.meta.url), "utf8").trim() as `0x${string}`;
