// USDC from Ethereum Sepolia to Stellar testnet over Circle CCTP V2.
// Pure functions only: this runs in the browser, the server and the scripts.
//
// A Stellar burn must name the CctpForwarder as both mintRecipient and
// destinationCaller, with the real recipient in the hook data. Anything else
// loses the funds for good.
//   https://developers.circle.com/cctp/references/stellar
//   https://developers.circle.com/cctp/references/stellar-contracts
//   https://developers.circle.com/cctp/references/technical-guide

import { StrKey } from "@stellar/stellar-sdk";

export type Hex = `0x${string}`;

/** Testnet and sandbox only. There is deliberately no mainnet entry. */
export const CCTP = {
  irisUrl: "https://iris-api-sandbox.circle.com",
  /** minFinalityThreshold of a Fast Transfer. */
  fastThreshold: 1000,
  sepolia: {
    domain: 0,
    chainId: 11155111,
    tokenMessenger: "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA",
    usdc: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
  },
  stellar: {
    domain: 27,
    forwarder: "CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ",
    messageTransmitter: "CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY",
    tokenMessengerMinter: "CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP",
  },
} as const;

/** The part of Sepolia's TokenMessengerV2 this app calls. */
export const TOKEN_MESSENGER_ABI = [
  {
    type: "function",
    name: "depositForBurnWithHook",
    stateMutability: "nonpayable",
    inputs: [
      { name: "amount", type: "uint256" },
      { name: "destinationDomain", type: "uint32" },
      { name: "mintRecipient", type: "bytes32" },
      { name: "burnToken", type: "address" },
      { name: "destinationCaller", type: "bytes32" },
      { name: "maxFee", type: "uint256" },
      { name: "minFinalityThreshold", type: "uint32" },
      { name: "hookData", type: "bytes" },
    ],
    outputs: [],
  },
] as const;

// ---- bytes ------------------------------------------------------------------

export function bytesToHex(bytes: Uint8Array): Hex {
  return `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

export function hexToBytes(hex: string): Uint8Array {
  if (!/^0x(?:[0-9a-fA-F]{2})*$/.test(hex)) throw new Error("not 0x-prefixed hex bytes");
  return Uint8Array.from(hex.slice(2).match(/../g) ?? [], (h) => parseInt(h, 16));
}

export function contractToBytes32(contractId: string): Hex {
  if (!StrKey.isValidContract(contractId)) throw new Error("not a Stellar contract address");
  return bytesToHex(StrKey.decodeContract(contractId));
}

/** An EVM address left-padded to the 32 bytes a CCTP message holds. */
function evmToBytes32(address: string): Hex {
  return `0x${address.slice(2).toLowerCase().padStart(64, "0")}`;
}

// ---- hook data --------------------------------------------------------------

// 24 zero bytes, uint32 version, uint32 length, then the recipient strkey.
const HOOK_HEAD = 32;
const MAX_STRKEY = 69; // M...

function assertRecipient(recipient: string): void {
  const valid =
    StrKey.isValidEd25519PublicKey(recipient) ||
    StrKey.isValidContract(recipient) ||
    StrKey.isValidMed25519PublicKey(recipient);
  if (!valid) throw new Error("the recipient must be a Stellar G, C or M address");
  if (recipient === CCTP.stellar.forwarder)
    throw new Error("the forwarder cannot be the recipient");
}

export function buildHookData(recipient: string): Hex {
  assertRecipient(recipient);
  const strkey = new TextEncoder().encode(recipient);
  const out = new Uint8Array(HOOK_HEAD + strkey.length);
  new DataView(out.buffer).setUint32(28, strkey.length);
  out.set(strkey, HOOK_HEAD);
  return bytesToHex(out);
}

/** The recipient in forwarder hook data. Refuses anything `buildHookData` would not write. */
export function parseHookData(hook: Hex): string {
  const bytes = hexToBytes(hook);
  if (bytes.length <= HOOK_HEAD || bytes.length > HOOK_HEAD + MAX_STRKEY)
    throw new Error("hook data has a bad length");
  if (bytes.subarray(0, 24).some((b) => b !== 0)) throw new Error("hook data has a bad prefix");
  const view = new DataView(bytes.buffer);
  if (view.getUint32(24) !== 0) throw new Error("unknown hook data version");
  if (view.getUint32(28) !== bytes.length - HOOK_HEAD)
    throw new Error("hook data has a bad recipient length");
  const recipient = new TextDecoder().decode(bytes.subarray(HOOK_HEAD));
  assertRecipient(recipient);
  // The decoder drops a byte order mark, so compare with the bytes we would write.
  if (buildHookData(recipient) !== bytesToHex(bytes))
    throw new Error("the hook data recipient is not plain text");
  return recipient;
}

// ---- amounts ----------------------------------------------------------------

// CCTP counts USDC in 6 decimals, Stellar in 7.

/** "12.5" to 6-decimal units. Refuses zero and anything it would have to round. */
export function parseCctpAmount(text: string): bigint {
  const m = /^(\d{1,15})(?:\.(\d{1,6}))?$/.exec(text.trim());
  const units = m ? BigInt(m[1]!) * 1_000_000n + BigInt((m[2] ?? "").padEnd(6, "0")) : 0n;
  if (units <= 0n) throw new Error("the amount must be above 0 with at most 6 decimals");
  return units;
}

export function cctpToStroops(amount: bigint): bigint {
  if (amount < 0n) throw new RangeError("negative amount");
  return amount * 10n;
}

export function stroopsToCctp(stroops: bigint): bigint {
  if (stroops < 0n) throw new RangeError("negative amount");
  if (stroops % 10n !== 0n) throw new RangeError("the amount has more than 6 decimals");
  return stroops / 10n;
}

// Circle advises 10 to 20% of room: a maxFee under the fee at burn time turns a
// Fast Transfer into a slow one. Only the actual fee is charged.
//   https://developers.circle.com/cctp/concepts/fees
const FEE_HEADROOM_PERCENT = 120n;
const BPS_SCALE = 8;

/** The most to pay for a transfer of `amount` at `feeBps` basis points, rounded up. */
export function maxFeeFor(amount: bigint, feeBps: number): bigint {
  if (!Number.isFinite(feeBps) || feeBps < 0 || feeBps >= 10_000)
    throw new RangeError("the fee rate is out of range");
  const scaled = BigInt(feeBps.toFixed(BPS_SCALE).replace(".", ""));
  const denominator = 10_000n * 10n ** BigInt(BPS_SCALE) * 100n;
  return (amount * scaled * FEE_HEADROOM_PERCENT + denominator - 1n) / denominator;
}

// ---- burn -------------------------------------------------------------------

export type BurnArgs = readonly [
  amount: bigint,
  destinationDomain: number,
  mintRecipient: Hex,
  burnToken: Hex,
  destinationCaller: Hex,
  maxFee: bigint,
  minFinalityThreshold: number,
  hookData: Hex,
];

/** Arguments of `depositForBurnWithHook`. `amount` includes the fee. */
export function burnArgs(amount: bigint, recipient: string, maxFee: bigint): BurnArgs {
  if (amount <= 0n) throw new RangeError("the amount must be above 0");
  if (maxFee < 0n || maxFee >= amount) throw new RangeError("the fee must be below the amount");
  const forwarder = contractToBytes32(CCTP.stellar.forwarder);
  return [
    amount,
    CCTP.stellar.domain,
    forwarder,
    CCTP.sepolia.usdc,
    forwarder,
    maxFee,
    CCTP.fastThreshold,
    buildHookData(recipient),
  ];
}

// ---- messages ---------------------------------------------------------------

export interface CctpMessage {
  version: number;
  sourceDomain: number;
  destinationDomain: number;
  nonce: Hex;
  sender: Hex;
  recipient: Hex;
  destinationCaller: Hex;
  minFinalityThreshold: number;
  finalityThresholdExecuted: number;
  bodyVersion: number;
  burnToken: Hex;
  mintRecipient: Hex;
  amount: bigint;
  messageSender: Hex;
  maxFee: bigint;
  feeExecuted: bigint;
  expirationBlock: bigint;
  hookData: Hex;
  /** null when the hook data does not name a Stellar recipient. */
  forwardRecipient: string | null;
}

const HEADER = 148;
const BODY = 228; // without the hook data
const MAX_MESSAGE = HEADER + 8192; // MessageTransmitter's body limit on Stellar

function forwardRecipientOf(hook: Hex): string | null {
  try {
    return parseHookData(hook);
  } catch {
    return null;
  }
}

/** Decode a CCTP V2 burn message. Says what it holds, not whether it is safe: see `validateMessage`. */
export function parseMessage(message: string): CctpMessage {
  if (message.length > 2 + MAX_MESSAGE * 2) throw new Error("message is too long");
  const bytes = hexToBytes(message);
  if (bytes.length < HEADER + BODY) throw new Error("message is too short");
  const view = new DataView(bytes.buffer);
  const u32 = (at: number) => view.getUint32(at);
  const b32 = (at: number) => bytesToHex(bytes.subarray(at, at + 32));
  const u256 = (at: number) => BigInt(b32(at));
  if (u32(0) !== 1 || u32(HEADER) !== 1) throw new Error("not a CCTP V2 message");
  const hookData = bytesToHex(bytes.subarray(HEADER + BODY));
  return {
    version: u32(0),
    sourceDomain: u32(4),
    destinationDomain: u32(8),
    nonce: b32(12),
    sender: b32(44),
    recipient: b32(76),
    destinationCaller: b32(108),
    minFinalityThreshold: u32(140),
    finalityThresholdExecuted: u32(144),
    bodyVersion: u32(HEADER),
    burnToken: b32(HEADER + 4),
    mintRecipient: b32(HEADER + 36),
    amount: u256(HEADER + 68),
    messageSender: b32(HEADER + 100),
    maxFee: u256(HEADER + 132),
    feeExecuted: u256(HEADER + 164),
    expirationBlock: u256(HEADER + 196),
    hookData,
    forwardRecipient: forwardRecipientOf(hookData),
  };
}

/**
 * Accept only an attested Sepolia to Stellar USDC burn through the forwarder.
 * The input may be hostile. Finality is not checked: a fast burn that Circle
 * attests as a standard one is still good.
 */
export function validateMessage(message: string): CctpMessage & { forwardRecipient: string } {
  const m = parseMessage(message);
  const forwarder = contractToBytes32(CCTP.stellar.forwarder);
  const expect = (ok: boolean, what: string) => {
    if (!ok) throw new Error(`not a transfer for this app: ${what}`);
  };
  expect(m.sourceDomain === CCTP.sepolia.domain, "source domain");
  expect(m.destinationDomain === CCTP.stellar.domain, "destination domain");
  expect(BigInt(m.nonce) !== 0n, "no nonce yet");
  expect(m.sender === evmToBytes32(CCTP.sepolia.tokenMessenger), "sender");
  expect(m.recipient === contractToBytes32(CCTP.stellar.tokenMessengerMinter), "recipient");
  expect(m.destinationCaller === forwarder, "destinationCaller");
  expect(m.mintRecipient === forwarder, "mintRecipient");
  expect(m.burnToken === evmToBytes32(CCTP.sepolia.usdc), "burn token");
  expect(m.amount > 0n && m.feeExecuted < m.amount, "amount");
  return { ...m, forwardRecipient: parseHookData(m.hookData) };
}
