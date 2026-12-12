import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  canonicalBody,
  gaianConfig,
  GaianError,
  minorFromThb,
  orderStatus,
  placeOrder,
  quoteThb,
  sign,
  thbFromMinor,
  verifyOrder,
  waitForOrder,
  type GaianConfig,
} from "./gaian";

const cfg = (fetchImpl: typeof fetch): GaianConfig => ({
  key: "gaian_pub_k",
  secret: "gaian_secret_s",
  base: "https://sandbox.example",
  userId: "usr_1",
  fetch: fetchImpl,
});

type Call = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
};

function fake(replies: Array<{ status?: number; json: unknown }>): {
  fetch: typeof fetch;
  calls: Call[];
} {
  const calls: Call[] = [];
  let i = 0;
  const f = (async (url: string, init: RequestInit) => {
    calls.push({
      url,
      method: init.method ?? "GET",
      headers: init.headers as Record<string, string>,
      body: init.body as string | undefined,
    });
    const r = replies[Math.min(i++, replies.length - 1)]!;
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200 });
  }) as unknown as typeof fetch;
  return { fetch: f, calls };
}

describe("signing", () => {
  it("sorts top-level keys and writes compact JSON", () => {
    expect(canonicalBody({ b: 1, a: { z: 1, y: 2 } })).toBe('{"a":{"z":1,"y":2},"b":1}');
    expect(canonicalBody(undefined)).toBe("");
  });

  it("matches an independently computed base64url HMAC and keeps the padding", () => {
    const body = canonicalBody({ quoteId: "qt_1" });
    const message = "gaian_pub_k" + "POST" + "/api/v2/orders" + "" + body + "1700000000";
    const expected = createHmac("sha256", "gaian_secret_s")
      .update(message)
      .digest("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_");
    expect(
      sign(
        { key: "gaian_pub_k", secret: "gaian_secret_s" },
        "POST",
        "/api/v2/orders",
        "",
        body,
        "1700000000",
      ),
    ).toBe(expected);
    // an HMAC-SHA256 digest is 32 bytes, so its base64 always ends in one "="
    expect(expected.endsWith("=")).toBe(true);
  });
});

describe("configuration", () => {
  it("is off unless the key, secret and user are all set", () => {
    expect(gaianConfig({})).toBeNull();
    expect(gaianConfig({ GAIAN_API_KEY: "k", GAIAN_API_SECRET: "s" })).toBeNull();
    expect(
      gaianConfig({ GAIAN_API_KEY: "k", GAIAN_API_SECRET: "s", GAIAN_USER_ID: "u" })?.base,
    ).toBe("https://sandbox.gaian.network");
  });

  it("refuses anything but a sandbox host", () => {
    const env = { GAIAN_API_KEY: "k", GAIAN_API_SECRET: "s", GAIAN_USER_ID: "u" };
    expect(gaianConfig({ ...env, GAIAN_BASE_URL: "https://api.gaian.network" })).toBeNull();
    expect(gaianConfig({ ...env, GAIAN_BASE_URL: "https://evil.example/sandbox" })).toBeNull();
  });
});

describe("amounts", () => {
  it("converts satang to baht and back", () => {
    expect(thbFromMinor(336_582n)).toBe(3365.82);
    expect(minorFromThb(3365.82)).toBe(336_582n);
    expect(minorFromThb(0.1 + 0.2)).toBe(30n);
  });
});

describe("the payout calls", () => {
  it("quotes a Thai QR in Stellar USDC and signs the request it sends", async () => {
    const { fetch, calls } = fake([
      {
        json: {
          success: true,
          requestId: "r",
          data: { quoteId: "qt_1", fiatAmount: 100, fiatCurrency: "THB", settlementAmount: "3.10" },
        },
      },
    ]);
    const q = await quoteThb(cfg(fetch), { qr: "000201...", thbMinor: 10_000n, payer: "GPAYER" });
    expect(q.quoteId).toBe("qt_1");
    const c = calls[0]!;
    expect(c.url).toBe("https://sandbox.example/api/v2/quote");
    expect(JSON.parse(c.body!)).toEqual({
      amount: 100,
      chainId: 148,
      country: "TH",
      fromAddress: "GPAYER",
      qrString: "000201...",
      settlementCurrency: "USDC",
      userId: "usr_1",
    });
    // the body that was sent is the canonical form that was signed
    expect(c.body).toBe(canonicalBody(JSON.parse(c.body!)));
    const ts = c.headers["X-Gaian-Timestamp"]!;
    expect(c.headers["X-Gaian-Signature"]).toBe(
      sign(
        { key: "gaian_pub_k", secret: "gaian_secret_s" },
        "POST",
        "/api/v2/quote",
        "",
        c.body!,
        ts,
      ),
    );
    expect(c.headers["X-Gaian-Key"]).toBe("gaian_pub_k");
  });

  it("places an order from a quote and verifies it with the transaction hash", async () => {
    const { fetch, calls } = fake([
      {
        json: {
          success: true,
          data: {
            orderId: "ord_1",
            status: 1,
            statusLabel: "awaiting_deposit",
            encodedTransaction: "AAAA",
            depositAddress: "GDEP",
          },
        },
      },
      { json: { success: true, data: { status: 2, statusLabel: "verified" } } },
    ]);
    const o = await placeOrder(cfg(fetch), "qt_1");
    expect(o.encodedTransaction).toBe("AAAA");
    await verifyOrder(cfg(fetch), "ord_1", "abc123");
    expect(calls[1]!.url).toBe("https://sandbox.example/api/v2/orders/ord_1/verify");
    expect(JSON.parse(calls[1]!.body!)).toEqual({ transactionHash: "abc123" });
  });

  it("turns Gaian's error codes into plain messages", async () => {
    const { fetch } = fake([
      { status: 403, json: { success: false, error: { code: "USER_NOT_ELIGIBLE", message: "x" } } },
    ]);
    const e = await quoteThb(cfg(fetch), { qr: "q", thbMinor: 1n, payer: "G" }).catch(
      (x: unknown) => x,
    );
    expect(e).toBeInstanceOf(GaianError);
    expect((e as GaianError).code).toBe("USER_NOT_ELIGIBLE");
    expect((e as GaianError).message).toMatch(/not approved this account for Thailand/);
  });

  it("reports an unreachable partner and a bad signature", async () => {
    const down = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    await expect(orderStatus(cfg(down), "o")).rejects.toMatchObject({
      code: "UNREACHABLE",
      status: 503,
    });
    const { fetch } = fake([{ status: 401, json: { message: "Signature verification failed" } }]);
    await expect(orderStatus(cfg(fetch), "o")).rejects.toMatchObject({
      code: "AUTH_FAILED",
      status: 401,
    });
  });
});

describe("waiting for an order", () => {
  const status = (s: number) => ({
    json: {
      success: true,
      data: {
        orderId: "o",
        status: s,
        statusLabel: String(s),
        fiatAmount: 100,
        fiatCurrency: "THB",
        settlementAmount: "3",
      },
    },
  });

  it("polls until the order is completed", async () => {
    const { fetch, calls } = fake([status(2), status(4), status(10)]);
    const slept: number[] = [];
    const last = await waitForOrder(cfg(fetch), "o", {
      intervalMs: 10,
      sleep: async (ms) => void slept.push(ms),
    });
    expect(last.status).toBe(10);
    expect(calls).toHaveLength(3);
    expect(slept).toEqual([10, 10]);
  });

  it("stops at a failed order and gives up at the timeout", async () => {
    const failed = fake([status(20)]);
    expect(
      (await waitForOrder(cfg(failed.fetch), "o", { sleep: async () => undefined })).status,
    ).toBe(20);
    const stuck = fake([status(4)]);
    const last = await waitForOrder(cfg(stuck.fetch), "o", {
      timeoutMs: 0,
      sleep: async () => undefined,
    });
    expect(last.status).toBe(4);
  });
});
