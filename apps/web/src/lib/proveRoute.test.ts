import { beforeEach, describe, expect, it, vi } from "vitest";

// The route's own job: who may call, what it takes, and how often.
const proveOnEthereum = vi.fn(async (id: bigint) => (void id, { status: "proven" }));

class Refused extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
vi.doMock("@/lib/operator", () => ({ proveOnEthereum, Refused }));
vi.doMock("@/lib/guard", () => import("./guard"));
vi.doMock("@/lib/limits", () => import("./limits"));

const { POST } = await import("../app/api/chain/prove/route");

const call = (body: unknown, headers: Record<string, string> = {}) =>
  POST(
    new Request("http://app.test/api/chain/prove", {
      method: "POST",
      headers: { origin: "http://app.test", host: "app.test", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

beforeEach(() => proveOnEthereum.mockClear());

describe("POST /api/chain/prove", () => {
  it("passes on the receipt number", async () => {
    expect(await (await call({ id: "11" })).json()).toEqual({ status: "proven" });
    expect(proveOnEthereum).toHaveBeenCalledWith(11n);
  });

  it("refuses another origin", async () => {
    expect((await call({ id: "11" }, { origin: "http://evil.test" })).status).toBe(403);
    expect(proveOnEthereum).not.toHaveBeenCalled();
  });

  it.each([
    ["not JSON", "{"],
    ["no id", {}],
    ["a number", { id: 11 }],
    ["zero", { id: "0" }],
    ["a negative id", { id: "-1" }],
    ["text", { id: "11a" }],
    ["more than a u64", { id: "18446744073709551616" }],
    ["an extra gas amount", { id: "11", gas: "1" }],
    ["a payer", { payer: "G", id: "11" }],
  ])("refuses %s", async (_, body) => {
    expect((await call(body)).status).toBe(400);
    expect(proveOnEthereum).not.toHaveBeenCalled();
  });

  it("passes on a refusal and hides other failures", async () => {
    proveOnEthereum.mockRejectedValueOnce(new Refused(404, "no such receipt"));
    const refused = await call({ id: "11" });
    expect([refused.status, await refused.json()]).toEqual([404, { error: "no such receipt" }]);
    vi.spyOn(console, "error").mockImplementationOnce(() => undefined);
    proveOnEthereum.mockRejectedValueOnce(new Error("secret detail"));
    const broken = await call({ id: "11" });
    expect(broken.status).toBe(503);
    expect(await broken.text()).not.toContain("secret detail");
  });

  it("allows 45 calls a minute per client, then answers 429 with Retry-After", async () => {
    const from = { "x-forwarded-for": "203.0.113.7" };
    for (let i = 0; i < 45; i++) expect((await call({ id: "11" }, from)).status).toBe(200);
    const res = await call({ id: "11" }, from);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(proveOnEthereum).toHaveBeenCalledTimes(45);
  });
});
