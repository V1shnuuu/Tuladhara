import { nativeToScVal } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { cursorLedger, toChainEvent } from "./events";

const event = (name: string, id: bigint | string, at = 1_796_739_219n) => ({
  id: "0026384473725632512-0000000005",
  topic: [
    nativeToScVal(name, { type: "symbol" }),
    typeof id === "bigint"
      ? nativeToScVal(id, { type: "u64" })
      : nativeToScVal(id, { type: "symbol" }),
  ],
  value: nativeToScVal(at, { type: "u64" }),
  ledger: 6_143_114,
  txHash: "d5c2",
});

describe("contract events", () => {
  it("reads a transition event: name, remittance id, ledger time", () => {
    expect(toChainEvent(event("finalized", 17n))).toEqual({
      key: "0026384473725632512-0000000005",
      kind: "finalized",
      id: "17",
      at: 1_796_739_219,
      ledger: 6_143_114,
      tx: "d5c2",
    });
  });

  it("ignores other events and malformed topics", () => {
    expect(toChainEvent(event("transfer", 1n))).toBeNull();
    expect(toChainEvent(event("opened", "x"))).toBeNull();
    expect(toChainEvent({ ...event("opened", 1n), topic: [] })).toBeNull();
  });

  it("finds the ledger in a cursor", () => {
    expect(cursorLedger("0026384473725632512-0000000005")).toBe(6_143_114);
    expect(cursorLedger("")).toBe(0);
  });
});
