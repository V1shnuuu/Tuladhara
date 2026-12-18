import { describe, expect, it } from "vitest";
import { fystack, FystackError, fystackConfig, type FystackConfig } from "./fystack";

const ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const PARTNER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

const env = {
  FYSTACK_BASE_URL: "http://localhost:8080",
  FYSTACK_EMAIL: "ops@example.test",
  FYSTACK_PASSWORD: "not-a-real-password",
  FYSTACK_WALLET_ID: "w1",
  FYSTACK_PARTNER_ADDRESS: PARTNER,
};

describe("fystackConfig", () => {
  it("is null unless every setting is present", () => {
    expect(fystackConfig(ISSUER, {})).toBeNull();
    expect(fystackConfig(ISSUER, { ...env, FYSTACK_PASSWORD: undefined })).toBeNull();
    expect(fystackConfig(ISSUER, env)).not.toBeNull();
  });

  it("accepts only a local stack", () => {
    expect(
      fystackConfig(ISSUER, { ...env, FYSTACK_BASE_URL: "http://127.0.0.1:8080/" }),
    ).not.toBeNull();
    expect(
      fystackConfig(ISSUER, { ...env, FYSTACK_BASE_URL: "https://api.fystack.io" }),
    ).toBeNull();
    expect(
      fystackConfig(ISSUER, { ...env, FYSTACK_BASE_URL: "http://localhost.evil.example" }),
    ).toBeNull();
  });

  it("rejects a partner that is not a Stellar account", () => {
    expect(fystackConfig(ISSUER, { ...env, FYSTACK_PARTNER_ADDRESS: "nope" })).toBeNull();
  });
});

type Reply = { status?: number; body: unknown; cookie?: string };

/** A fake wallet: replies in order and records each request. */
function fake(replies: Reply[]) {
  const seen: { url: string; method: string; cookie: string | null; body: unknown }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    const r = replies.shift();
    if (!r) throw new Error("unexpected request");
    const headers = new Headers({ "content-type": "application/json" });
    if (r.cookie) headers.append("set-cookie", `${r.cookie}; Path=/; HttpOnly`);
    const h = new Headers(init.headers);
    seen.push({
      url,
      method: init.method ?? "GET",
      cookie: h.get("cookie"),
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    });
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers });
  }) as unknown as typeof fetch;
  return { f, seen };
}

function cfg(f: typeof fetch): FystackConfig {
  return { ...fystackConfig(ISSUER, env)!, fetch: f };
}

const login: Reply = { body: { data: { id: "u1" } }, cookie: "session=abc" };

describe("fystackConfig treasury", () => {
  const TREASURY = "GDQP2KPQGKIHYJGXNUIYOMHARUARCA7DJT5FO2FFOOKY3B2WSQHG4W37";
  it("is optional", () => {
    expect(fystackConfig(ISSUER, env)!.treasury).toBeUndefined();
    expect(
      fystackConfig(ISSUER, { ...env, FYSTACK_TREASURY_ADDRESS: "" })!.treasury,
    ).toBeUndefined();
  });
  it("is kept when it is a Stellar account", () => {
    expect(fystackConfig(ISSUER, { ...env, FYSTACK_TREASURY_ADDRESS: TREASURY })!.treasury).toBe(
      TREASURY,
    );
  });
  it("makes the config null when it is not a Stellar account", () => {
    expect(fystackConfig(ISSUER, { ...env, FYSTACK_TREASURY_ADDRESS: "nope" })).toBeNull();
  });
});

describe("login", () => {
  it("opens the session before any payment and reuses it", async () => {
    const { f, seen } = fake([
      login,
      { status: 201, body: { data: { transaction: { id: "t1", status: "signing" } } } },
    ]);
    const c = fystack(cfg(f));
    await c.login();
    expect(seen).toHaveLength(1);
    await c.sendUsdc("1", "a");
    expect(seen.filter((s) => s.url.endsWith("/auth/login"))).toHaveLength(1);
  });

  it("fails with AUTH_FAILED on a refused login", async () => {
    const { f } = fake([{ status: 401, body: { error: { code: "invalid", message: "no" } } }]);
    await expect(fystack(cfg(f)).login()).rejects.toMatchObject({ code: "AUTH_FAILED" });
  });
});

describe("sendUsdc", () => {
  it("logs in, then sends USDC with the session cookie", async () => {
    const { f, seen } = fake([
      login,
      { status: 201, body: { data: { transaction: { id: "t1", status: "signing" } } } },
    ]);
    const tx = await fystack(cfg(f)).sendUsdc("12.5", "tuladhara 7");
    expect(tx.id).toBe("t1");
    expect(seen[0]!.url).toBe("http://localhost:8080/api/v1/auth/login");
    expect(seen[1]!.cookie).toBe("session=abc");
    expect(seen[1]!.body).toEqual({
      wallet_id: "w1",
      to: PARTNER,
      amount: "12.5",
      memo: "tuladhara 7",
      memo_type: "text",
      asset_code: "USDC",
      asset_issuer: ISSUER,
    });
  });

  it("sends the CSRF header the wallet requires on every request", async () => {
    const seenHeaders: Array<string | null> = [];
    const inner = fake([
      login,
      { status: 201, body: { data: { transaction: { id: "t1", status: "signing" } } } },
    ]);
    const f = (async (url: string, init: RequestInit) => {
      seenHeaders.push(new Headers(init.headers).get("x-csrf-protection"));
      return inner.f(url, init);
    }) as unknown as typeof fetch;
    await fystack(cfg(f)).sendUsdc("1", "a");
    expect(seenHeaders).toEqual(["1", "1"]);
  });

  it("reuses the session for a second payment", async () => {
    const { f, seen } = fake([
      login,
      { status: 201, body: { data: { transaction: { id: "t1", status: "signing" } } } },
      { status: 201, body: { data: { transaction: { id: "t2", status: "signing" } } } },
    ]);
    const c = fystack(cfg(f));
    await c.sendUsdc("1", "a");
    await c.sendUsdc("1", "b");
    expect(seen.filter((s) => s.url.endsWith("/auth/login"))).toHaveLength(1);
  });

  it("maps a bad login to AUTH_FAILED", async () => {
    const { f } = fake([{ status: 401, body: { error: { code: "invalid", message: "no" } } }]);
    await expect(fystack(cfg(f)).sendUsdc("1", "a")).rejects.toMatchObject({ code: "AUTH_FAILED" });
  });

  it("treats a payment held for approval as a failure, never as sent", async () => {
    const { f } = fake([login, { status: 202, body: { data: { request: { id: "r1" } } } }]);
    await expect(fystack(cfg(f)).sendUsdc("1", "a")).rejects.toMatchObject({ code: "HELD" });
  });

  it("maps an unreachable wallet to UNREACHABLE", async () => {
    const f = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    await expect(fystack(cfg(f)).sendUsdc("1", "a")).rejects.toMatchObject({ code: "UNREACHABLE" });
  });

  it("surfaces the wallet's own error code", async () => {
    const { f } = fake([
      login,
      { status: 422, body: { error: { code: "insufficient_balance", message: "low" } } },
    ]);
    const err = await fystack(cfg(f))
      .sendUsdc("1", "a")
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FystackError);
    expect((err as FystackError).code).toBe("insufficient_balance");
    expect((err as FystackError).status).toBe(422);
  });
});

describe("waitConfirmed", () => {
  it("returns the transaction once it is confirmed", async () => {
    const hash = "d".repeat(64);
    const { f } = fake([
      login,
      { body: { data: { id: "t1", status: "broadcast" } } },
      { body: { data: { id: "t1", status: "confirmed", txHash: hash } } },
    ]);
    const tx = await fystack(cfg(f)).waitConfirmed("t1", 10_000);
    expect(tx.txHash).toBe(hash);
  });

  it("fails when signing fails", async () => {
    const { f } = fake([
      login,
      { body: { data: { id: "t1", status: "failed", error: "quorum lost" } } },
    ]);
    await expect(fystack(cfg(f)).waitConfirmed("t1", 10_000)).rejects.toMatchObject({
      code: "SIGN_FAILED",
    });
  });

  it("times out instead of waiting forever", async () => {
    const { f } = fake([login, { body: { data: { id: "t1", status: "signing" } } }]);
    await expect(fystack(cfg(f)).waitConfirmed("t1", 0)).rejects.toMatchObject({ code: "TIMEOUT" });
  });
});
