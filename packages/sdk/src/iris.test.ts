import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchFastFeeBps, IrisError, waitForAttestation } from "./iris.js";

const HASH = `0x${"3".repeat(64)}`;
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const complete = { status: "complete", message: "0xaabb", attestation: "0xccdd" };
const one = (item: object) => reply({ messages: [item] });

/** Answer with `replies` in turn, then keep repeating the last. */
function stub(...replies: (Response | Error)[]) {
  const fetch = vi.fn(async (url: string) => {
    void url;
    const next = replies.length > 1 ? replies.shift()! : replies[0]!;
    if (next instanceof Error) throw next;
    return next.clone();
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

const wait = (timeoutMs = 2000) => waitForAttestation(HASH, { timeoutMs, pollMs: 10 });
const problem = (kind: IrisError["problem"]) => expect.objectContaining({ problem: kind });

afterEach(() => vi.unstubAllGlobals());

describe("waitForAttestation", () => {
  it("polls through not found and pending until complete", async () => {
    const fetch = stub(
      reply({ error: "Message not found for provided parameters" }, 404),
      one({ status: "pending_confirmations", attestation: "PENDING" }),
      one({ ...complete, destinationMintTxHash: "ab".repeat(32) }),
    );
    await expect(wait()).resolves.toEqual({
      message: "0xaabb",
      attestation: "0xccdd",
      mintTxHash: "ab".repeat(32),
    });
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetch.mock.calls[0]![0]).toBe(
      `https://iris-api-sandbox.circle.com/v2/messages/0?transactionHash=${HASH}`,
    );
  });

  it("says not found, pending or timed out apart", async () => {
    stub(reply({}, 404));
    await expect(wait(40)).rejects.toEqual(problem("not_found"));
    stub(one({ status: "pending_confirmations", delayReason: "insufficient_fee" }));
    await expect(wait(40)).rejects.toThrow("insufficient_fee");
    await expect(wait(40)).rejects.toEqual(problem("pending"));
    stub(new DOMException("aborted", "TimeoutError"));
    await expect(wait(40)).rejects.toEqual(problem("timeout"));
    stub(reply({}, 503));
    await expect(wait(40)).rejects.toEqual(problem("timeout"));
  });

  it("stops at once on a refusal", async () => {
    const fetch = stub(reply({}, 429));
    await expect(wait()).rejects.toEqual(problem("http"));
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["no list", reply({})],
    ["no message", reply({ messages: [] })],
    ["two messages", reply({ messages: [complete, complete] })],
    ["no status", one({})],
    ["complete without an attestation", one({ ...complete, attestation: "PENDING" })],
    ["complete with an empty message", one({ ...complete, message: "0x" })],
    ["not JSON", new Response("<html>", { status: 200 })],
  ])("refuses %s", async (_, response) => {
    stub(response);
    await expect(wait()).rejects.toEqual(problem("bad_response"));
  });

  it("never puts anything but a hash into the URL", async () => {
    const fetch = stub(reply({}));
    await expect(waitForAttestation("0x1&x=2", { timeoutMs: 40 })).rejects.toThrow("hash");
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("fetchFastFeeBps", () => {
  it("reads the fast entry wherever it is", async () => {
    stub(
      reply([
        { finalityThreshold: 2000, minimumFee: 0 },
        { finalityThreshold: 1000, minimumFee: 1.3 },
      ]),
    );
    await expect(fetchFastFeeBps()).resolves.toBe(1.3);
  });

  it.each([
    ["an HTTP error", reply({}, 500), "http"],
    ["an object", reply({}), "bad_response"],
    ["no fast entry", reply([{ finalityThreshold: 2000, minimumFee: 0 }]), "bad_response"],
    ["a text fee", reply([{ finalityThreshold: 1000, minimumFee: "1" }]), "bad_response"],
    ["a negative fee", reply([{ finalityThreshold: 1000, minimumFee: -1 }]), "bad_response"],
  ] as const)("refuses %s", async (_, response, kind) => {
    stub(response);
    await expect(fetchFastFeeBps()).rejects.toEqual(problem(kind));
  });
});
