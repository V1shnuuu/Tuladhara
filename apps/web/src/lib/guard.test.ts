import { describe, expect, it } from "vitest";
import {
  Budget,
  certainlyNotSent,
  clientKey,
  freshEnough,
  MAX_OPEN_AGE_SECS,
  RateLimiter,
  sameOrigin,
} from "./guard";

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

describe("Budget", () => {
  it("hands out up to the limit per window", () => {
    let t = 0;
    const b = new Budget(100n, 1000, () => t);
    expect(b.reserve(60n)).not.toBeNull();
    expect(b.reserve(41n)).toBeNull();
    expect(b.reserve(40n)).not.toBeNull();
    t = 999;
    expect(b.reserve(1n)).toBeNull();
    t = 1000;
    expect(b.reserve(100n)).not.toBeNull();
  });

  it("lets only what fits through when requests run in parallel", async () => {
    const b = new Budget(100n, 1000, () => 0);
    const take = async () => {
      const release = b.reserve(60n);
      await Promise.resolve();
      return release !== null;
    };
    expect(await Promise.all([take(), take(), take()])).toEqual([true, false, false]);
  });

  it("gives back a released reservation once", () => {
    const b = new Budget(100n, 1000, () => 0);
    const release = b.reserve(60n)!;
    b.reserve(40n);
    release();
    release();
    expect(b.reserve(61n)).toBeNull();
    expect(b.reserve(60n)).not.toBeNull();
  });

  it("releases only when nothing can have been sent", () => {
    const sure = ["the network refused the transaction (ERROR)", "transaction ab12 failed"];
    for (const m of sure) expect(certainlyNotSent(new Error(m)), m).toBe(true);
    const unsure = ["transaction ab12 was not confirmed in time", "fetch failed", "socket hang up"];
    for (const m of unsure) expect(certainlyNotSent(new Error(m)), m).toBe(false);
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
