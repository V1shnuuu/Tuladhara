import { describe, expect, it } from "vitest";
import { isSimulatedOrder, SIMULATED_ORDER_PREFIX, simulatedOrderId } from "./payout.js";

describe("simulated payouts", () => {
  it("builds an order id that is recognised as simulated", () => {
    const id = simulatedOrderId(7n, 1_797_000_000_000);
    expect(id).toBe("preview-7-1797000000000");
    expect(id.startsWith(SIMULATED_ORDER_PREFIX)).toBe(true);
    expect(isSimulatedOrder(id)).toBe(true);
  });

  it("treats a missing or empty order id as nothing measured", () => {
    expect(isSimulatedOrder(null)).toBe(true);
    expect(isSimulatedOrder(undefined)).toBe(true);
    expect(isSimulatedOrder("")).toBe(true);
  });

  it("still recognises the ids earlier demo scripts wrote on chain", () => {
    expect(isSimulatedOrder("e2e-order-14-1796736915528")).toBe(true);
    expect(isSimulatedOrder("arb-1796733629917")).toBe(true);
  });

  it("treats a partner order id as measured", () => {
    expect(isSimulatedOrder("ord_01H8XGJWBWBAQ4ZP")).toBe(false);
    expect(isSimulatedOrder("my-preview-order")).toBe(false);
  });
});
