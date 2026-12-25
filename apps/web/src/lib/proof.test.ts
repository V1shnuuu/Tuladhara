import type { Delivery, ProofRecord } from "@tuladhara/sdk";
import { describe, expect, it, vi } from "vitest";
import { compareProof, earlierLinks, lookUp, prove, type ProofIo, type ProofState } from "./proof";

const record: ProofRecord = {
  id: 11n,
  usdcAmount: 1_000_000_000n,
  marketLocalMinor: 342_003n,
  quotedLocalMinor: 339_950n,
  paidLocalMinor: 339_950n,
  deliveredLocalMinor: 339_950n,
  spreadOpenBps: 61n,
  spreadPaidBps: -48n,
  basis: 0,
  finalizedAt: 1_797_821_471n,
  currency: "0x5448420000000000000000000000000000000000000000000000000000000000",
  payoutOrderId: "0x707265766965772d313100000000000000000000000000000000000000000000",
};

function io(over: Partial<ProofIo> = {}) {
  const clock = { at: 0 };
  const stub: ProofIo = {
    stellar: async () => record,
    ethereum: async () => null,
    send: async () => ({ status: "sent", hash: "h1", confirmed: true }),
    delivery: async () => undefined,
    history: async () => undefined,
    sleep: async (ms) => void (clock.at += ms),
    now: () => clock.at,
    ...over,
  };
  return { stub, clock };
}

const links = (hash: string) => ({ stellar: `s:${hash}`, axelar: `a:${hash}` });
const held = { record, simulated: true, unverified: false };

async function follow(stub: ProofIo, current = () => true) {
  const states: ProofState[] = [];
  await prove(stub, links, (s) => states.push(s), current);
  return states;
}

describe("compareProof", () => {
  it("shows every field as Ethereum holds it", () => {
    const rows = compareProof(record, record);
    expect(rows).toHaveLength(Object.keys(record).length);
    expect(rows.every((r) => r.same)).toBe(true);
    const shown = Object.fromEntries(rows.map((r) => [r.label, r.ethereum]));
    expect(shown).toMatchObject({
      "Receipt number": "11",
      Sent: "100.00 USDC",
      Arrived: "฿3,399.50",
      "Spread at payout": "−0.48%",
      Currency: "THB",
      "Payout reference": "preview-11",
    });
  });

  it.each(Object.keys(record) as (keyof ProofRecord)[])("notices a different %s", (key) => {
    const value = record[key];
    const changed =
      typeof value === "bigint" ? value + 1n : typeof value === "number" ? 1 : `${value}1`;
    const rows = compareProof(record, { ...record, [key]: changed });
    expect(rows.filter((r) => !r.same)).toHaveLength(1);
  });
});

describe("lookUp", () => {
  it("finds a proven receipt without asking for anything", async () => {
    const send = vi.fn();
    const { stub } = io({ ethereum: async () => held, send });
    await expect(lookUp(stub)).resolves.toMatchObject({ kind: "proven", payout: "simulated" });
    expect(send).not.toHaveBeenCalled();
  });

  it("does not call an unverified payout simulated", async () => {
    const { stub } = io({ ethereum: async () => ({ ...held, unverified: true }) });
    await expect(lookUp(stub)).resolves.toMatchObject({ payout: "unverified" });
  });

  it("says when Ethereum holds nothing, or cannot be read", async () => {
    await expect(lookUp(io().stub)).resolves.toEqual({ kind: "unproven", note: null });
    const broken = io({ ethereum: async () => Promise.reject(new Error("down")) });
    await expect(lookUp(broken.stub)).resolves.toMatchObject({ kind: "unproven" });
  });

  it("links an earlier proof when Axelarscan lists it", async () => {
    const found: Delivery = {
      status: "executed",
      call: { transactionHash: "old" },
      executed: { transactionHash: "0xe" },
    };
    const { stub } = io({ history: async () => found });
    await expect(earlierLinks(stub, links)).resolves.toEqual({
      stellar: "s:old",
      axelar: "a:old",
      sepolia: "https://sepolia.etherscan.io/tx/0xe",
    });
    await expect(earlierLinks(io().stub, links)).resolves.toBeNull();
  });
});

describe("prove", () => {
  it("follows the message until Ethereum holds the receipt", async () => {
    let reads = 0;
    const { stub } = io({
      ethereum: async () => (++reads < 3 ? null : held),
      delivery: async () => ({ status: "approved", executed: { transactionHash: "0xe" } }),
    });
    const states = await follow(stub);
    expect(states[1]).toMatchObject({
      kind: "working",
      stage: "Approved on Ethereum; being stored",
    });
    expect(states.at(-1)).toMatchObject({
      kind: "proven",
      links: { stellar: "s:h1", sepolia: "https://sepolia.etherscan.io/tx/0xe" },
    });
  });

  it("shows the proof at once and adds the Sepolia link when Axelarscan has it", async () => {
    let asked = 0;
    const { stub } = io({
      ethereum: async () => held,
      delivery: async () =>
        ++asked < 3
          ? { status: "approved" }
          : { status: "executed", executed: { transactionHash: "0xe" } },
    });
    const states = await follow(stub);
    expect(states.at(-2)).toMatchObject({ kind: "proven", links: { stellar: "s:h1" } });
    expect(states.at(-1)).toMatchObject({
      kind: "proven",
      links: { sepolia: "https://sepolia.etherscan.io/tx/0xe" },
    });
  });

  it("reads Ethereum when the server says it is already there", async () => {
    const delivery = vi.fn();
    const { stub } = io({
      send: async () => ({ status: "proven" }),
      ethereum: async () => held,
      delivery,
    });
    expect((await follow(stub)).at(-1)).toMatchObject({ kind: "proven" });
    expect(delivery).not.toHaveBeenCalled();
  });

  it("does not link a send nobody has confirmed or seen", async () => {
    const { stub } = io({ send: async () => ({ status: "sent", hash: "h", confirmed: false }) });
    expect((await follow(stub)).at(-1)).toMatchObject({ kind: "failed", links: {} });
  });

  it("stops on an Axelar error, on a refusal and after the time limit", async () => {
    const error = io({ delivery: async () => ({ status: "error" }) });
    expect((await follow(error.stub)).at(-1)).toMatchObject({
      kind: "failed",
      message: expect.stringContaining("could not deliver"),
    });
    const refused = io({ send: async () => Promise.reject(new Error("Try again later.")) });
    expect((await follow(refused.stub)).at(-1)).toMatchObject({
      kind: "failed",
      message: "Try again later.",
    });
    const slow = io();
    expect((await follow(slow.stub)).at(-1)).toMatchObject({ kind: "failed" });
    expect(slow.clock.at).toBe(5 * 60_000);
  });

  it("reads nothing more once the receipt has been left", async () => {
    const ethereum = vi.fn(async () => null);
    const { stub } = io({ ethereum });
    await follow(stub, () => false);
    expect(ethereum).not.toHaveBeenCalled();
  });
});
