import { beforeEach, describe, expect, it, vi } from "vitest";
import deployment from "../../../../deployments/testnet.json";

// The route's own job: what it refuses before asking for money, and what it asks for.
const market = {
  asset: "THB",
  price: "2934500000000",
  decimals: 14,
  timestamp: 1_799_999_900,
  readAt: 0,
  source: "CSOURCE",
};
const readMarket = vi.fn(async (): Promise<typeof market | null> => market);
const charged = vi.fn();
const createChargeGuard = vi.fn(
  (options: { recipient: string; price: string }) =>
    async (request: Request, respond: () => Promise<Response>) => {
      void options;
      const response = await respond();
      if (!response.ok) return response;
      charged(request.url);
      return new Response(null, { status: 402 });
    },
);
vi.doMock("@tuladhara/mpp/server", () => ({ createChargeGuard }));
vi.doMock("@/lib/oracle", () => ({ readMarket }));
vi.doMock("@/lib/quote", () => import("./quote"));

/** A fresh module each time: the route keeps its guard. */
async function get(query = "", env: Record<string, string> = {}) {
  vi.resetModules();
  vi.stubEnv("MPP_SECRET_KEY", "unit-test-secret-unit-test-secret");
  vi.stubEnv("MPP_PAY_TO", "");
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  const { GET } = await import("../app/api/mpp/quote/route");
  return GET(new Request(`http://app.test/api/mpp/quote${query}`));
}

beforeEach(() => vi.clearAllMocks());

describe("GET /api/mpp/quote", () => {
  it("asks an unpaid request for 0.001 USDC to the operator", async () => {
    expect((await get("?usdc=100")).status).toBe(402);
    expect(createChargeGuard).toHaveBeenCalledWith(
      expect.objectContaining({ price: "0.001", recipient: deployment.accounts.operator }),
    );
  });

  it("pays MPP_PAY_TO when it is set", async () => {
    await get("", { MPP_PAY_TO: "GOTHER" });
    expect(createChargeGuard).toHaveBeenCalledWith(
      expect.objectContaining({ recipient: "GOTHER" }),
    );
  });

  it.each(["?usdc=0", "?usdc=201", "?usdc=abc"])("refuses %s before any payment", async (q) => {
    const res = await get(q);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "usdc must be between 0.01 and 200" });
    expect(createChargeGuard).not.toHaveBeenCalled();
  });

  it.each(["", "too-short"])("is off with the secret %j", async (secret) => {
    const res = await get("?usdc=100", { MPP_SECRET_KEY: secret });
    expect(res.status).toBe(503);
    expect((await res.json()).error).toContain("MPP_SECRET_KEY");
    expect(createChargeGuard).not.toHaveBeenCalled();
  });

  it("takes no payment when the oracle is unavailable", async () => {
    readMarket.mockResolvedValueOnce(null);
    const res = await get("?usdc=100");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "oracle unavailable" });
    expect(charged).not.toHaveBeenCalled();
  });
});
