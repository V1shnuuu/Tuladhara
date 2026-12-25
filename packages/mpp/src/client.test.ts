import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { createPayingFetch, receiptTransaction } from "./client";

// Made on each run and never funded; nothing here reaches the network.
const SECRET = Keypair.random().secret();

describe("createPayingFetch", () => {
  it("passes a free response through", async () => {
    const paying = createPayingFetch(SECRET, { fetch: async () => new Response("free") });
    const res = await paying("http://app.test/");
    expect(await res.text()).toBe("free");
    expect(receiptTransaction(res)).toBeNull();
  });
});

describe("receiptTransaction", () => {
  it("reads the settlement hash", () => {
    const receipt = Buffer.from(
      JSON.stringify({
        method: "stellar",
        reference: "ab".repeat(32),
        status: "success",
        timestamp: "2026-12-25T00:00:00.000Z",
      }),
    ).toString("base64url");
    const res = new Response(null, { headers: { "Payment-Receipt": receipt } });
    expect(receiptTransaction(res)).toBe("ab".repeat(32));
  });
});
