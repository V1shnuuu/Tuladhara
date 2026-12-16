import { describe, expect, it, vi } from "vitest";
import { mapLimit, retryBusy } from "./limit.js";

describe("mapLimit", () => {
  it("keeps the order and never exceeds the limit", async () => {
    let running = 0;
    let peak = 0;
    const out = await mapLimit([5, 4, 3, 2, 1, 0], 2, async (n) => {
      peak = Math.max(peak, ++running);
      await new Promise((r) => setTimeout(r, n));
      running--;
      return n * 10;
    });
    expect(out).toEqual([50, 40, 30, 20, 10, 0]);
    expect(peak).toBe(2);
  });

  it("handles an empty list", async () => {
    expect(await mapLimit([], 3, async (x) => x)).toEqual([]);
  });
});

describe("retryBusy", () => {
  it("retries a busy server, including a plain error object", async () => {
    const fn = vi
      .fn()
      .mockRejectedValueOnce({ code: -32004, message: "preflight queue full; retry later" })
      .mockResolvedValue("ok");
    await expect(retryBusy(fn, 3, 0)).resolves.toBe("ok");
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("does not retry other errors", async () => {
    const fn = vi.fn().mockRejectedValue(new Error("bad contract id"));
    await expect(retryBusy(fn, 3, 0)).rejects.toThrow("bad contract id");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("gives up after the last try", async () => {
    const fn = vi.fn().mockRejectedValue(new Error("429"));
    await expect(retryBusy(fn, 3, 0)).rejects.toThrow("429");
    expect(fn).toHaveBeenCalledTimes(3);
  });
});
