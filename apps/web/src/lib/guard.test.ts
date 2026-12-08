import { describe, expect, it } from "vitest";
import { clientKey, freshEnough, MAX_OPEN_AGE_SECS, RateLimiter, sameOrigin } from "./guard";

describe("RateLimiter", () => {
  it("allows up to the limit per window, per key", () => {
    let t = 0;
    const rl = new RateLimiter(2, 1000, () => t);
    expect(rl.take("a")).toBe(0);
    expect(rl.take("a")).toBe(0);
    expect(rl.take("a")).toBe(1000);
    expect(rl.take("b")).toBe(0);
    t = 400;
    expect(rl.take("a")).toBe(600);
    t = 1000;
    expect(rl.take("a")).toBe(0);
  });
});

describe("request checks", () => {
  const h = (o: Record<string, string>) => new Headers(o);

  it("accepts same-origin posts only", () => {
    expect(sameOrigin(h({ origin: "https://tuladhara.app", host: "tuladhara.app" }))).toBe(true);
    expect(sameOrigin(h({ origin: "http://127.0.0.1:3000", host: "127.0.0.1:3000" }))).toBe(true);
    expect(sameOrigin(h({ origin: "https://evil.example", host: "tuladhara.app" }))).toBe(false);
    expect(sameOrigin(h({ host: "tuladhara.app" }))).toBe(false);
    expect(sameOrigin(h({ origin: "null", host: "tuladhara.app" }))).toBe(false);
    expect(
      sameOrigin(
        h({
          origin: "https://tuladhara.app",
          host: "internal:8080",
          "x-forwarded-host": "tuladhara.app",
        }),
      ),
    ).toBe(true);
  });

  it("keys clients by the first forwarded address", () => {
    expect(clientKey(h({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" }))).toBe("203.0.113.7");
    expect(clientKey(h({}))).toBe("local");
  });

  it("only escrows recently opened payments", () => {
    expect(freshEnough(1000n, 1000 + MAX_OPEN_AGE_SECS)).toBe(true);
    expect(freshEnough(1000n, 1001 + MAX_OPEN_AGE_SECS)).toBe(false);
  });
});
