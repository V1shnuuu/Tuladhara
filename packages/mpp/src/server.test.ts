// No network: issuing and refusing a challenge is local. Settlement needs testnet (scripts/mpp-client.ts).
import { describe, expect, it, vi } from "vitest";
import { createChargeGuard } from "./server";

const options = {
  recipient: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  price: "0.001",
  secretKey: "unit-test-secret-unit-test-secret",
};
const url = "http://app.test/api/mpp/quote";

describe("createChargeGuard", () => {
  it("asks for payment in test USDC", async () => {
    const res = await createChargeGuard(options)(new Request(url), () => Response.json({ a: 1 }));
    expect(res.status).toBe(402);
    expect(res.headers.get("WWW-Authenticate")).toMatch(/^Payment /);
    expect(res.headers.get("Payment-Receipt")).toBeNull();
    const encoded = res.headers.get("WWW-Authenticate")!.match(/request="([^"]+)"/)![1]!;
    expect(JSON.parse(Buffer.from(encoded, "base64url").toString())).toMatchObject({
      amount: "10000",
      recipient: options.recipient,
      methodDetails: { network: "stellar:testnet" },
    });
  });

  it("returns a failed response without asking for payment", async () => {
    const respond = vi.fn(() => Response.json({ error: "down" }, { status: 503 }));
    const res = await createChargeGuard(options)(new Request(url), respond);
    expect(res.status).toBe(503);
    expect(res.headers.get("WWW-Authenticate")).toBeNull();
    expect(respond).toHaveBeenCalledOnce();
  });

  it("does not serve a credential it did not issue", async () => {
    const res = await createChargeGuard(options)(
      new Request(url, { headers: { Authorization: "Payment nonsense" } }),
      () => Response.json({ secret: true }),
    );
    expect(res.status).toBe(402);
    expect(await res.text()).not.toContain('"secret"');
  });

  it("refuses a short secret", () => {
    expect(() => createChargeGuard({ ...options, secretKey: "short" })).toThrow("32");
  });
});
