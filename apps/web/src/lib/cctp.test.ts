import { afterEach, describe, expect, it, vi } from "vitest";
import {
  amountToSend,
  BurnError,
  burnFailure,
  deadBurns,
  follow,
  isRejection,
  oneBurn,
  parseBridgeAmount,
  parseRecord,
  pollDelayMs,
  quoteFor,
  readAnswer,
  replacementOf,
  usdcText,
  type BurnRecord,
  type FollowEvent,
  type FollowIo,
  type RouteAnswer,
  type TxFacts,
} from "./cctp";

const HASH = `0x${"a".repeat(64)}`;
const G = "GCQ3EFKKMOVPXPXIOSJY6FGSZEFFRDRSMGXEKWLF2Y7FO6X72XW2LXJD";
const FROM = `0x${"1".repeat(40)}`;
const MESSENGER = "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA";

describe("bridge amount", () => {
  it("reads plain and grouped amounts up to the limit", () => {
    expect(parseBridgeAmount("25")).toEqual({ units: 25_000_000n });
    expect(parseBridgeAmount(" 200.000000 ")).toEqual({ units: 200_000_000n });
    for (const bad of ["", "0", "1,5", "12,34", "1.0000001", "-1", "abc", "1,0000"])
      expect(parseBridgeAmount(bad)).toHaveProperty("error");
    expect(parseBridgeAmount("200.000001")).toEqual({ error: expect.stringContaining("limit") });
    // Grouped commas are read, then the limit applies.
    expect(parseBridgeAmount("1,000")).toEqual({ error: expect.stringContaining("limit") });
  });

  it("shows the most Circle takes and the least that arrives", () => {
    expect(quoteFor(100_000_000n, 1)).toEqual({ maxFee: 12_000n, least: 99_988_000n });
    expect(quoteFor(10_000n, 1)).toBeNull();
  });

  it("writes USDC with at least two places", () => {
    expect(usdcText(25_000_000n)).toBe("25.00");
    expect(usdcText(99_988_000n)).toBe("99.988");
    expect(usdcText(1n)).toBe("0.000001");
  });

  it("fills Amount with whole cents, rounded down and within the limit", () => {
    expect(amountToSend(99_999_999n)).toBe(99.99);
    expect(amountToSend(24_997_000n)).toBe(24.99);
    expect(amountToSend(9_999n)).toBe(0);
    expect(amountToSend(500_000_000n)).toBe(200);
  });
});

describe("saved record", () => {
  const good = { burnHash: HASH, destination: G, amount: "25000000", from: FROM, nonce: 4 };

  it("reads what it wrote", () => {
    expect(parseRecord(JSON.stringify(good))).toEqual(good);
  });

  it.each([null, "", "{", "null", "[]", "7", '"x"', "{}", '{"burnHash":"0x12"}'])(
    "ignores %s",
    (text) => expect(parseRecord(text)).toBeNull(),
  );

  it("keeps the burn when another field is damaged or hostile", () => {
    const bad = {
      burnHash: HASH,
      destination: "<img src=x>",
      amount: "1e9",
      from: 5,
      nonce: -1,
      extra: "ignored",
    };
    expect(parseRecord(JSON.stringify(bad))).toEqual({
      burnHash: HASH,
      destination: null,
      amount: null,
      from: null,
      nonce: null,
    });
  });
});

describe("failures", () => {
  const rejected = { name: "ContractFunctionExecutionError", cause: { code: 4001 } };

  it("finds a wallet's refusal however deep", () => {
    expect(isRejection(rejected)).toBe(true);
    expect(isRejection(new Error("no"))).toBe(false);
    const loop: { cause?: unknown } = {};
    loop.cause = loop;
    expect(isRejection(loop)).toBe(false);
  });

  it("says whether money moved", () => {
    for (const stage of ["before", "approve", "send"] as const)
      expect(burnFailure(stage, rejected)).toContain("No USDC moved");
    expect(burnFailure("before", new Error("rpc"))).toContain("No USDC moved");
    expect(burnFailure("approve", new Error("rpc"))).toContain("No USDC moved");
    const unsure = burnFailure("send", new Error("rpc"));
    expect(unsure).toContain("cannot tell");
    expect(unsure).not.toMatch(/nothing|no USDC moved/i);
    expect(burnFailure("send", new BurnError("as written"))).toBe("as written");
  });

  it("lets one burn run at a time", async () => {
    let calls = 0;
    const slow = () => new Promise<number>((r) => setTimeout(() => r(++calls), 5));
    expect(await Promise.all([oneBurn(slow), oneBurn(slow)])).toEqual([1, null]);
    await expect(oneBurn(async () => Promise.reject(new Error("x")))).rejects.toThrow("x");
    expect(await oneBurn(slow)).toBe(2);
  });
});

describe("after the burn", () => {
  it("reads the route's answers", () => {
    const done = { status: "done", recipient: G, arrived: "24997000", mintHash: "b".repeat(64) };
    expect(readAnswer(200, done, null)).toEqual({
      kind: "done",
      recipient: G,
      arrived: 24_997_000n,
      mintHash: "b".repeat(64),
    });
    expect(readAnswer(200, { ...done, mintHash: "javascript:1" }, null)).toMatchObject({
      mintHash: null,
    });
    expect(readAnswer(200, { status: "pending" }, null)).toEqual({ kind: "wait" });
    expect(readAnswer(200, null, null)).toEqual({ kind: "wait" });
    expect(readAnswer(429, { error: "busy" }, "50")).toEqual({
      kind: "wait",
      note: "busy",
      delayMs: 50_000,
    });
    expect(readAnswer(503, { error: "out of fees" }, null)).toEqual({
      kind: "wait",
      note: "out of fees",
    });
    expect(readAnswer(409, { error: "no trustline" }, null)).toEqual({
      kind: "stopped",
      message: "no trustline",
    });
  });

  it("polls gently, far under 45 a minute, and gives up after 20 minutes", () => {
    const times: number[] = [];
    for (let t = 0, wait = pollDelayMs(0); wait !== null; wait = pollDelayMs(t)) {
      times.push(t);
      t += wait;
    }
    const busiest = Math.max(
      ...times.map((a) => times.filter((b) => b >= a && b < a + 60_000).length),
    );
    expect(busiest).toBeLessThanOrEqual(6);
    expect(times.length).toBeLessThanOrEqual(55);
    expect(pollDelayMs(20 * 60_000)).toBeNull();
  });
});

describe("a pasted replacement", () => {
  const record: BurnRecord = {
    burnHash: HASH as `0x${string}`,
    destination: G,
    amount: "25000000",
    from: FROM,
    nonce: 4,
  };
  const tx: TxFacts = {
    from: FROM,
    to: MESSENGER,
    nonce: 4,
    mined: true,
    burn: { amount: 25_000_000n, recipient: G },
  };
  const judge = (change: Partial<TxFacts>, r = record) =>
    replacementOf(r, { ...tx, ...change }, MESSENGER);

  it("recognises the same burn sent again", () => {
    expect(judge({})).toBe("burn");
    expect(judge({ mined: false })).toBe("burn");
  });

  it("recognises a mined cancellation with the same nonce", () => {
    expect(judge({ to: FROM, burn: null })).toBe("cancelled");
  });

  it("changes nothing for anything else", () => {
    expect(judge({ from: `0x${"2".repeat(40)}` })).toBe("unrelated");
    expect(judge({ nonce: 5 })).toBe("unrelated");
    expect(judge({ burn: { amount: 1n, recipient: G } })).toBe("unrelated");
    expect(judge({ to: FROM, burn: null, mined: false })).toBe("unrelated");
    expect(judge({ to: FROM, burn: null }, { ...record, nonce: null })).toBe("unrelated");
    expect(judge({ to: MESSENGER, burn: null })).toBe("unrelated");
  });
});

describe("following a burn", () => {
  const record: BurnRecord = {
    burnHash: HASH as `0x${string}`,
    destination: G,
    amount: "25000000",
    from: FROM,
    nonce: 4,
  };
  const STORE = "tuladhara.testnet.cctp-burn";
  const done: RouteAnswer = { kind: "done", recipient: G, arrived: 24n, mintHash: null };

  function run(
    answers: RouteAnswer[],
    states: Awaited<ReturnType<FollowIo["check"]>>[] = ["mined"],
    saved: BurnRecord = record,
  ) {
    const store = new Map([[STORE, JSON.stringify(saved)]]);
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    deadBurns.clear();
    const io: FollowIo = {
      ask: vi.fn(async () => (answers.length > 1 ? answers.shift()! : answers[0]!)),
      check: vi.fn(async () => (states.length > 1 ? states.shift()! : states[0]!)),
      sleep: async () => undefined,
      now: () => 0,
    };
    const events: FollowEvent[] = [];
    let turns = 0;
    const finished = follow(
      record,
      io,
      (e) => events.push(e),
      () => turns++ < 40,
    );
    return { finished, events, io, kept: () => store.has(STORE) };
  }

  afterEach(() => vi.unstubAllGlobals());

  it("waits, then forgets the record only once delivered", async () => {
    const r = run([{ kind: "wait" }, done]);
    await r.finished;
    expect(r.events.map((e) => e.kind)).toEqual(["waiting", "done"]);
    expect(r.kept()).toBe(false);
  });

  it("keeps the record when the hash paid another wallet", async () => {
    const r = run([{ ...done, recipient: `G${"A".repeat(55)}` }]);
    await r.finished;
    expect(r.events.map((e) => e.kind)).toEqual(["stopped"]);
    expect(r.kept()).toBe(true);
  });

  it("keeps the record when the route refuses", async () => {
    const r = run([{ kind: "stopped", message: "no trustline" }]);
    await r.finished;
    expect(r.kept()).toBe(true);
  });

  it("forgets a burn that reverted", async () => {
    const r = run([{ kind: "wait" }], ["failed"]);
    await r.finished;
    expect(r.events).toEqual([{ kind: "dead" }]);
    expect(r.kept()).toBe(false);
  });

  it("calls a transaction missing only after two looks", async () => {
    const r = run([{ kind: "wait" }, { kind: "wait" }, done], ["missing"]);
    await r.finished;
    expect(r.events.map((e) => (e.kind === "waiting" ? e.missing : e.kind))).toEqual([
      false,
      true,
      "done",
    ]);
  });

  it("moves to the hash a speed-up saved", async () => {
    const moved = { ...record, burnHash: `0x${"b".repeat(64)}` as `0x${string}` };
    const r = run([done], ["mined"], moved);
    await r.finished;
    expect(r.events).toEqual([{ kind: "moved", record: moved }]);
    expect(r.io.ask).not.toHaveBeenCalled();
  });
});
