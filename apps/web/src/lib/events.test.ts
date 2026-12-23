import { nativeToScVal, rpc } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import { cursorLedger, recentEvents, toChainEvent } from "./events";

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

describe("recent events", () => {
  it("keeps an earlier page when a later one fails, without repeating it", async () => {
    const cursor = "0026384473725632512-0000000005"; // ledger 6,143,114
    const nth = (n: number) => ({ ...event("opened", BigInt(n)), id: `${cursor}-${n}` });
    const first = { events: [nth(1), nth(2)], cursor, latestLedger: 6_143_200 };
    // Overlaps the first page by one, so a repeat would show.
    const next = { events: [nth(2), nth(3)], cursor, latestLedger: 6_143_114 };
    vi.spyOn(rpc.Server.prototype, "getHealth").mockResolvedValue({
      oldestLedger: 6_100_000,
      latestLedger: 6_143_200,
    } as rpc.Api.GetHealthResponse);
    const getEvents = vi
      .spyOn(rpc.Server.prototype, "getEvents")
      .mockResolvedValueOnce(first as unknown as rpc.Api.GetEventsResponse)
      .mockRejectedValueOnce(new Error("rpc down"))
      .mockResolvedValueOnce(next as unknown as rpc.Api.GetEventsResponse);

    await expect(recentEvents()).rejects.toThrow("rpc down");
    const events = await recentEvents();

    expect(events.map((e) => e.id)).toEqual(["3", "2", "1"]);
    expect(getEvents.mock.calls[2]![0]).toMatchObject({ cursor });
    vi.restoreAllMocks();
  });
});
