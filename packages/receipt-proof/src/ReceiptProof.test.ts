import { concatHex, sliceHex, stringToHex, toHex } from "viem";
import { beforeEach, describe, expect, it } from "vitest";
import { deploy } from "./harness.js";
import { encodePayload, golden, VECTORS, word, type Vector } from "./vectors.js";

const SIMULATED = 0;
const FYSTACK = 1;
const UNVERIFIED = 2;
const NAMES = ["typical", "negative", "extremes"] as const;

/** `payload` with its 32-byte word number `index` replaced. */
function withWord(payload: `0x${string}`, index: number, value: `0x${string}`) {
  const tail = index === 12 ? [] : [sliceHex(payload, (index + 1) * 32)];
  const head = index === 0 ? [] : [sliceHex(payload, 0, index * 32)];
  return concatHex([...head, value, ...tail]);
}

const asReceipt = (v: Vector) => {
  const { orderId, currency, ...numbers } = v;
  return { ...numbers, currency: word(currency), payoutOrderId: word(orderId) };
};

describe("ReceiptProof", () => {
  let chain: Awaited<ReturnType<typeof deploy>>;
  beforeEach(async () => {
    chain = await deploy();
  });

  it.each(NAMES)("the %s golden bytes are what viem encodes", (name) => {
    expect(golden(name)).toBe(encodePayload(VECTORS[name]));
  });

  it.each(NAMES)("stores the %s golden payload, field for field", async (name) => {
    const { logs } = await chain.execute(golden(name));
    expect(logs).toHaveLength(1);
    const [receipt, simulated] = (await chain.getReceipt(VECTORS[name].id)) as unknown[];
    expect(receipt).toEqual(asReceipt(VECTORS[name]));
    expect(simulated).toBe(true);
  });

  it("keeps a negative spread negative", async () => {
    await chain.execute(golden("negative"));
    const [receipt] = (await chain.getReceipt(2n)) as [{ spreadPaidBps: bigint }];
    expect(receipt.spreadPaidBps).toBe(-48n);
  });

  it("refuses another source chain", async () => {
    const run = chain.execute(golden("typical"), { chain: "stellar" });
    await expect(run).rejects.toThrow("WrongSource");
  });

  it("refuses another source address", async () => {
    const run = chain.execute(golden("typical"), { source: `C${"B".repeat(55)}` });
    await expect(run).rejects.toThrow("WrongSource");
  });

  it("refuses a call the gateway has not approved", async () => {
    const run = chain.execute(golden("typical"), { approve: false });
    await expect(run).rejects.toThrow("NotApprovedByGateway");
    await expect(chain.getReceipt(1n)).rejects.toThrow("UnknownReceipt");
  });

  it("refuses a payload one byte short or one word long", async () => {
    const payload = golden("typical");
    await expect(chain.execute(sliceHex(payload, 0, 415))).rejects.toThrow("WrongLength");
    const long = concatHex([payload, toHex(0n, { size: 32 })]);
    await expect(chain.execute(long)).rejects.toThrow("WrongLength");
  });

  it("refuses another version", async () => {
    const run = chain.execute(encodePayload(VECTORS.typical, 2n));
    await expect(run).rejects.toThrow("WrongVersion");
  });

  it("refuses a basis it does not know", async () => {
    const run = chain.execute(encodePayload({ ...VECTORS.typical, basis: 3 }));
    await expect(run).rejects.toThrow("WrongBasis");
  });

  it("refuses a number too wide for its field", async () => {
    const wide = withWord(golden("typical"), 2, toHex(2n ** 127n, { size: 32 }));
    await expect(chain.execute(wide)).rejects.toThrow("reverted without a reason");
  });

  it("accepts the same receipt again and changes nothing", async () => {
    await chain.execute(golden("typical"));
    const again = await chain.execute(golden("typical"));
    expect(again.logs).toHaveLength(0);
  });

  it("refuses different content for a stored id", async () => {
    await chain.execute(golden("typical"));
    for (let index = 2; index <= 12; index++) {
      const changed = withWord(golden("typical"), index, toHex(1n, { size: 32 }));
      await expect(chain.execute(changed), `word ${index}`).rejects.toThrow("ConflictingReceipt");
    }
    const [receipt] = (await chain.getReceipt(1n)) as unknown[];
    expect(receipt).toEqual(asReceipt(VECTORS.typical));
  });

  it("has no receipt for an unknown id", async () => {
    await expect(chain.getReceipt(9n)).rejects.toThrow("UnknownReceipt");
  });

  it.each([
    ["preview-1-1797000000000", SIMULATED],
    ["e2e-order-7", SIMULATED],
    ["arb-7", SIMULATED],
    ["", SIMULATED],
    [`fystack-${"0f".repeat(32)}`, FYSTACK],
    ["fystack-not-a-hash", UNVERIFIED],
    ["GAIAN-12345", UNVERIFIED],
  ])("never reports order %j as a measured payout", async (orderId, kind) => {
    const payload = withWord(
      golden("typical"),
      12,
      orderId ? word(orderId) : stringToHex("", { size: 32 }),
    );
    await chain.execute(payload);
    const [, simulated, payoutKind] = (await chain.getReceipt(1n)) as unknown[];
    expect(simulated).toBe(true);
    expect(payoutKind).toBe(kind);
  });
});
