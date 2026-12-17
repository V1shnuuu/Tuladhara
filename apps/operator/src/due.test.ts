import { describe, expect, it } from "vitest";
import { due } from "./due.js";

const at = { pay_deadline: 1_000n, challenge_deadline: 2_000n };

describe("operator schedule", () => {
  it("finalizes attested deliveries right away", () => {
    expect(due({ ...at, state: "Delivered" }, 0)).toBe("finalize");
  });

  it("finalizes silence only after the challenge window", () => {
    expect(due({ ...at, state: "Paid" }, 2_000)).toBeNull();
    expect(due({ ...at, state: "Paid" }, 2_001)).toBe("finalize_unchallenged");
  });

  it("refunds an unpaid escrow only after the pay window", () => {
    expect(due({ ...at, state: "Funded" }, 1_000)).toBeNull();
    expect(due({ ...at, state: "Funded" }, 1_001)).toBe("refund_unpaid");
  });

  it("refunds a dispute the arbiter left open, only after the arbiter's deadline", () => {
    expect(due({ ...at, state: "Disputed" }, 2_000)).toBeNull();
    expect(due({ ...at, state: "Disputed" }, 2_001)).toBe("refund_disputed");
  });

  it("leaves everything else to people", () => {
    for (const state of ["Opened", "EscrowReady", "Finalized", "Resolved", "Refunded"] as const)
      expect(due({ ...at, state }, 1e12)).toBeNull();
  });
});
