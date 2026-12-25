import { beforeEach, describe, expect, it, vi } from "vitest";

// The route's own job: who may call, what it takes, and how often.
const cctpMint = vi.fn(async (hash: string) => {
  void hash;
  return { status: "pending" };
});

class Refused extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
vi.doMock("@/lib/operator", () => ({ cctpMint, Refused }));
vi.doMock("@/lib/guard", () => import("./guard"));
vi.doMock("@/lib/limits", () => import("./limits"));

const { POST } = await import("../app/api/chain/cctp/route");
const HASH = `0x${"a".repeat(64)}`;

const call = (body: unknown, headers: Record<string, string> = {}) =>
  POST(
    new Request("http://app.test/api/chain/cctp", {
      method: "POST",
      headers: { origin: "http://app.test", host: "app.test", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

beforeEach(() => cctpMint.mockClear());

describe("POST /api/chain/cctp", () => {
  it("passes on a lower-cased hash", async () => {
    const res = await call({ burnHash: `0x${"A".repeat(64)}` });
    expect(await res.json()).toEqual({ status: "pending" });
    expect(cctpMint).toHaveBeenCalledWith(HASH);
  });

  it("refuses another origin", async () => {
    expect((await call({ burnHash: HASH }, { origin: "http://evil.test" })).status).toBe(403);
  });

  it.each([
    ["not JSON", "{"],
    ["no hash", {}],
    ["a short hash", { burnHash: "0x12" }],
    ["a number", { burnHash: 1 }],
    ["an extra message", { burnHash: HASH, message: "0x00" }],
    ["an extra recipient", { recipient: "G", burnHash: HASH }],
  ])("refuses %s", async (_, body) => {
    expect((await call(body)).status).toBe(400);
    expect(cctpMint).not.toHaveBeenCalled();
  });

  it("passes on a refusal and hides other failures", async () => {
    cctpMint.mockRejectedValueOnce(new Refused(409, "no trustline"));
    const refused = await call({ burnHash: HASH });
    expect([refused.status, await refused.json()]).toEqual([409, { error: "no trustline" }]);
    vi.spyOn(console, "error").mockImplementationOnce(() => undefined);
    cctpMint.mockRejectedValueOnce(new Error("secret detail"));
    const broken = await call({ burnHash: HASH });
    expect(broken.status).toBe(503);
    expect(await broken.text()).not.toContain("secret detail");
  });

  it("allows 45 calls a minute per client, then answers 429 with Retry-After", async () => {
    const from = { "x-forwarded-for": "203.0.113.9" };
    for (let i = 0; i < 45; i++) expect((await call({ burnHash: HASH }, from)).status).toBe(200);
    const res = await call({ burnHash: HASH }, from);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(cctpMint).toHaveBeenCalledTimes(45);
  });
});
