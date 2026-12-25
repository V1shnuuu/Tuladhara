import { describe, expect, it } from "vitest";
import {
  buildHookData,
  burnArgs,
  CCTP,
  cctpToStroops,
  contractToBytes32,
  maxFeeFor,
  parseCctpAmount,
  parseHookData,
  parseMessage,
  stroopsToCctp,
  validateMessage,
  type Hex,
} from "./cctp.js";

// Every byte below is written out by hand or copied from Circle's sandbox, never
// produced by the code under test.

const G = "GCQ3EFKKMOVPXPXIOSJY6FGSZEFFRDRSMGXEKWLF2Y7FO6X72XW2LXJD";
const C = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const M = "MCQ3EFKKMOVPXPXIOSJY6FGSZEFFRDRSMGXEKWLF2Y7FO6X72XW2KAAAAAAAAAAAA5M2U";

const ZEROS_24 = "00".repeat(24);
const G_HEX =
  "4743513345464b4b4d4f5650585058494f534a59364647535a454646524452534d4758454b574c46325937464f365837325857324c584a44";
const C_HEX =
  "434249454c544b3659425a4a5535555032575751455543594b4c50553641554e5a324251345757464549453355534349484d585144414d41";
const M_HEX =
  "4d43513345464b4b4d4f5650585058494f534a59364647535a454646524452534d4758454b574c46325937464f365837325857324b414141414141414141414141354d3255";
const hook = (length: string, strkey: string): Hex => `0x${ZEROS_24}00000000${length}${strkey}`;
const G_HOOK = hook("00000038", G_HEX);

const FORWARDER = "3de86ac50b47eaf2840fe23e48179551660fd1072fba6f445d4a6bd7af4ab93e";
const USDC = "0000000000000000000000001c7d4b196cb0c7b01d743fbc6116a902379c7238";
const MESSENGER = "0000000000000000000000008fe6b999dc680ccfdd5bf7eb0974218be2542daa";
const STELLAR_MINTER = "da6f9ee0786c812344d82817ef19b648b4af120f8bd10bf658e6b99eacff24b8";
const OTHER = "11".repeat(32);
const word = (n: number) => n.toString(16).padStart(64, "0");

/** A fast burn of 2.5 USDC with a 0.000250 fee, field by field in wire order. */
const FIELDS = {
  version: "00000001",
  sourceDomain: "00000000",
  destinationDomain: "0000001b",
  nonce: "ab".repeat(32),
  sender: MESSENGER,
  recipient: STELLAR_MINTER,
  destinationCaller: FORWARDER,
  minFinality: "000003e8",
  finalityExecuted: "000003e8",
  bodyVersion: "00000001",
  burnToken: USDC,
  mintRecipient: FORWARDER,
  amount: word(2_500_000),
  messageSender: "22".repeat(32),
  maxFee: word(300),
  feeExecuted: word(250),
  expirationBlock: word(12_500_000),
  hookData: G_HOOK.slice(2),
};
const build = (change: Partial<typeof FIELDS> = {}) =>
  `0x${Object.values({ ...FIELDS, ...change }).join("")}`;

// Sepolia burn 0x3337edb482c4a3e7e7927b598b6cfb37e077caca72d66d361daf3351b628af94:
// a standard transfer of 1 USDC, minted on Stellar testnet.
const REAL_MESSAGE = [
  "0x00000001000000000000001bae1d890b17d594730c0bf996a214bb8ca1a25bcf19f60f2a51794b",
  "8442f30a3a0000000000000000000000008fe6b999dc680ccfdd5bf7eb0974218be2542daada6f9e",
  "e0786c812344d82817ef19b648b4af120f8bd10bf658e6b99eacff24b83de86ac50b47eaf2840fe2",
  "3e48179551660fd1072fba6f445d4a6bd7af4ab93e000007d0000007d00000000100000000000000",
  "00000000001c7d4b196cb0c7b01d743fbc6116a902379c72383de86ac50b47eaf2840fe23e481795",
  "51660fd1072fba6f445d4a6bd7af4ab93e0000000000000000000000000000000000000000000000",
  "0000000000000f4240000000000000000000000000826abf3b74c59b6aec8a0d4af07fe5fc81a0fe",
  "0f000000000000000000000000000000000000000000000000000000000000000000000000000000",
  "00000000000000000000000000000000000000000000000000000000000000000000000000000000",
  "00000000000000000000000000000000000000000000000000000000000000000000000000000000",
  "0000000000000000384743513345464b4b4d4f5650585058494f534a59364647535a454646524452",
  "534d4758454b574c46325937464f365837325857324c584a44",
].join("");

// Sepolia burn 0x51572404e55c67539029e298e3bd8c36e83976c176898bc961f668fd0b8048d4:
// a real message to Stellar that does not go through the forwarder.
const NOT_FORWARDED = [
  "0x00000001000000000000001b43fa676595af215de9ce934daf1080f5eb094003eee5fd77d7d3a2",
  "29e11a24820000000000000000000000008fe6b999dc680ccfdd5bf7eb0974218be2542daada6f9e",
  "e0786c812344d82817ef19b648b4af120f8bd10bf658e6b99eacff24b889c4467aec4bad07f27482",
  "2b7bafd8f410035ba37167ec25eb0964ae9de0f2df000003e8000003e80000000100000000000000",
  "00000000001c7d4b196cb0c7b01d743fbc6116a902379c723889c4467aec4bad07f274822b7bafd8",
  "f410035ba37167ec25eb0964ae9de0f2df0000000000000000000000000000000000000000000000",
  "000000000000149a1200000000000000000000000035287f9fe9758ae55bd33a0b941001444bcf4d",
  "d600000000000000000000000000000000000000000000000000000000000000a200000000000000",
  "00000000000000000000000000000000000000000000000087000000000000000000000000000000",
  "000000000000000000000000000062644300000000000001bb",
].join("");

describe("addresses and hook data", () => {
  it("turns the forwarder into its 32 bytes", () => {
    expect(contractToBytes32(CCTP.stellar.forwarder)).toBe(`0x${FORWARDER}`);
    expect(contractToBytes32(CCTP.stellar.tokenMessengerMinter)).toBe(`0x${STELLAR_MINTER}`);
    expect(() => contractToBytes32(G)).toThrow();
  });

  it.each([
    ["G", G, G_HOOK],
    ["C", C, hook("00000038", C_HEX)],
    ["M", M, hook("00000045", M_HEX)],
  ])("writes and reads a %s recipient", (_, recipient, bytes) => {
    expect(buildHookData(recipient)).toBe(bytes);
    expect(parseHookData(bytes)).toBe(recipient);
  });

  it("refuses a recipient that is not a Stellar account or contract", () => {
    for (const bad of [`0x${USDC}`, "", G.slice(1), `${G} `, CCTP.stellar.forwarder])
      expect(() => buildHookData(bad)).toThrow();
  });

  it("refuses hook data with a wrong prefix, version or length", () => {
    expect(() => parseHookData(`0x01${G_HOOK.slice(4)}`)).toThrow("prefix");
    expect(() => parseHookData(`0x${ZEROS_24}0000000100000038${G_HEX}`)).toThrow("version");
    expect(() => parseHookData(hook("00000037", G_HEX))).toThrow("recipient length");
    expect(() => parseHookData(hook("00000039", G_HEX))).toThrow("recipient length");
    expect(() => parseHookData(`${G_HOOK}00`)).toThrow("recipient length");
    expect(() => parseHookData(hook("00000000", ""))).toThrow("bad length");
    expect(() => parseHookData(hook("00000046", "41".repeat(70)))).toThrow("bad length");
    expect(() => parseHookData(hook("00000038", "41".repeat(56)))).toThrow("G, C or M");
    // A UTF-8 byte order mark, which a text decoder drops without saying.
    expect(() => parseHookData(hook("0000003b", `efbbbf${G_HEX}`))).toThrow("plain text");
  });
});

describe("amounts", () => {
  it("parses up to 6 decimals and nothing else", () => {
    expect(parseCctpAmount("1")).toBe(1_000_000n);
    expect(parseCctpAmount("0.000001")).toBe(1n);
    expect(parseCctpAmount(" 12.5 ")).toBe(12_500_000n);
    for (const bad of ["0", "0.000000", "0.0000001", "-1", "1e3", "1,5", ".5", "5.", ""])
      expect(() => parseCctpAmount(bad)).toThrow();
  });

  it("converts between 6 and 7 decimals without rounding", () => {
    expect(cctpToStroops(1n)).toBe(10n);
    expect(cctpToStroops(2_500_000n)).toBe(25_000_000n);
    expect(stroopsToCctp(25_000_000n)).toBe(2_500_000n);
    expect(stroopsToCctp(0n)).toBe(0n);
    for (const bad of [1n, 9n, 11n, 25_000_001n, -10n])
      expect(() => stroopsToCctp(bad)).toThrow(RangeError);
    expect(() => cctpToStroops(-1n)).toThrow(RangeError);
  });

  it("rounds the maximum fee up, with 20% of room", () => {
    expect(maxFeeFor(100_000_000n, 1)).toBe(12_000n); // 100 USDC at 1 bps
    expect(maxFeeFor(1_000_000n, 1)).toBe(120n);
    expect(maxFeeFor(1_000_001n, 1)).toBe(121n);
    expect(maxFeeFor(1n, 1)).toBe(1n);
    expect(maxFeeFor(1_000_000n, 1.3)).toBe(156n);
    expect(maxFeeFor(1_000_000n, 0)).toBe(0n);
    for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY, 10_000])
      expect(() => maxFeeFor(1n, bad)).toThrow(RangeError);
  });
});

describe("burn arguments", () => {
  it("names the forwarder as mintRecipient and destinationCaller", () => {
    expect(burnArgs(2_500_000n, G, 300n)).toEqual([
      2_500_000n,
      27,
      `0x${FORWARDER}`,
      "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
      `0x${FORWARDER}`,
      300n,
      1000,
      G_HOOK,
    ]);
  });

  it("refuses no amount and a fee that eats it", () => {
    expect(() => burnArgs(0n, G, 0n)).toThrow(RangeError);
    expect(() => burnArgs(100n, G, 100n)).toThrow(RangeError);
    expect(() => burnArgs(100n, G, -1n)).toThrow(RangeError);
  });
});

describe("messages", () => {
  it("reads every field", () => {
    expect(validateMessage(build())).toEqual({
      version: 1,
      sourceDomain: 0,
      destinationDomain: 27,
      nonce: `0x${"ab".repeat(32)}`,
      sender: `0x${MESSENGER}`,
      recipient: `0x${STELLAR_MINTER}`,
      destinationCaller: `0x${FORWARDER}`,
      minFinalityThreshold: 1000,
      finalityThresholdExecuted: 1000,
      bodyVersion: 1,
      burnToken: `0x${USDC}`,
      mintRecipient: `0x${FORWARDER}`,
      amount: 2_500_000n,
      messageSender: `0x${"22".repeat(32)}`,
      maxFee: 300n,
      feeExecuted: 250n,
      expirationBlock: 12_500_000n,
      hookData: G_HOOK,
      forwardRecipient: G,
    });
  });

  it("accepts a real Sepolia to Stellar message", () => {
    const m = validateMessage(REAL_MESSAGE);
    expect(m.amount).toBe(1_000_000n);
    expect(m.feeExecuted).toBe(0n);
    expect(m.forwardRecipient).toBe(G);
    expect(m.nonce).toBe("0xae1d890b17d594730c0bf996a214bb8ca1a25bcf19f60f2a51794b8442f30a3a");
  });

  it("refuses a real message that skips the forwarder", () => {
    expect(parseMessage(NOT_FORWARDED).destinationDomain).toBe(27);
    expect(() => validateMessage(NOT_FORWARDED)).toThrow("not a transfer for this app");
  });

  it.each<[string, Partial<typeof FIELDS>, string]>([
    ["message version", { version: "00000000" }, "CCTP V2"],
    ["body version", { bodyVersion: "00000002" }, "CCTP V2"],
    ["source domain", { sourceDomain: "00000006" }, "source domain"],
    ["destination domain", { destinationDomain: "00000000" }, "destination domain"],
    ["nonce", { nonce: "00".repeat(32) }, "nonce"],
    ["sender", { sender: OTHER }, "sender"],
    ["recipient", { recipient: OTHER }, "recipient"],
    ["destinationCaller", { destinationCaller: OTHER }, "destinationCaller"],
    ["open destinationCaller", { destinationCaller: "00".repeat(32) }, "destinationCaller"],
    ["mintRecipient", { mintRecipient: OTHER }, "mintRecipient"],
    ["burn token", { burnToken: OTHER }, "burn token"],
    ["dirty address padding", { burnToken: `01${USDC.slice(2)}` }, "burn token"],
    ["zero amount", { amount: word(0), feeExecuted: word(0) }, "amount"],
    ["fee above the amount", { feeExecuted: word(2_500_000) }, "amount"],
    ["no hook data", { hookData: "" }, "hook data"],
    ["hook length", { hookData: hook("00000039", G_HEX).slice(2) }, "recipient length"],
    ["trailing bytes", { hookData: `${G_HOOK.slice(2)}00` }, "recipient length"],
  ])("refuses a wrong %s", (_, change, reason) => {
    expect(() => validateMessage(build(change))).toThrow(reason);
  });

  it("refuses truncated, over-long and non-hex input", () => {
    const good = build();
    expect(() => validateMessage(good.slice(0, 2 + 375 * 2))).toThrow("too short");
    expect(() => validateMessage(good.slice(0, -2))).toThrow("recipient length");
    expect(() => validateMessage(good.slice(0, -1))).toThrow("hex");
    expect(() => validateMessage(`${good}${"00".repeat(9000)}`)).toThrow("too long");
    expect(() => validateMessage(good.slice(2))).toThrow("hex");
    expect(() => validateMessage(`${good.slice(0, -2)}zz`)).toThrow("hex");
    expect(() => validateMessage("0x")).toThrow("too short");
  });
});
