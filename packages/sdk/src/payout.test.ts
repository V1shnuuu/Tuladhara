import { describe, expect, it } from "vitest";
import {
  fystackOrderId,
  fystackTxHash,
  isSimulatedOrder,
  payoutKind,
  SIMULATED_ORDER_PREFIX,
  simulatedOrderId,
} from "./payout.js";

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

  it("does not treat an unknown order id as measured, since no partner is connected", () => {
    expect(isSimulatedOrder("ord_01H8XGJWBWBAQ4ZP")).toBe(true);
    expect(isSimulatedOrder("my-preview-order")).toBe(true);
  });

  it("classifies every kind of order id", () => {
    const hash = "a".repeat(64);
    expect(payoutKind(null)).toBe("simulated");
    expect(payoutKind("preview-3-1")).toBe("simulated");
    expect(payoutKind("e2e-order-1-2")).toBe("simulated");
    expect(payoutKind(fystackOrderId(hash))).toBe("mpc-settled");
    expect(payoutKind("ord_01H8XGJWBWBAQ4ZP")).toBe("unverified");
    expect(payoutKind("my-preview-order")).toBe("unverified");
    expect(payoutKind("fystack-nothex")).toBe("unverified");
    expect(payoutKind(`fystack-${"a".repeat(63)}`)).toBe("unverified");
  });

  it("counts an MPC-settled payout as not measured, since the baht leg is simulated", () => {
    expect(isSimulatedOrder(fystackOrderId("b".repeat(64)))).toBe(true);
  });

  it("reads the transaction hash back out of a Fystack order id", () => {
    const hash = "c".repeat(64);
    expect(fystackTxHash(fystackOrderId(hash))).toBe(hash);
    expect(fystackTxHash("fystack-nothex")).toBeNull();
    expect(fystackTxHash("preview-1-2")).toBeNull();
    expect(fystackTxHash(null)).toBeNull();
  });
});
