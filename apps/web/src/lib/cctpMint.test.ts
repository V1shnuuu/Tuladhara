import { Account, Contract, Keypair, StrKey, TransactionBuilder } from "@stellar/stellar-sdk";
import { IrisError, TESTNET, type Attested, type Hex } from "@tuladhara/sdk";
import { describe, expect, it, vi } from "vitest";
import { MintRefused, mintBurn, mintSigner, type MintDeps } from "./cctpMint";

// Messages are written out field by field; the real validator reads them.
const G = "GCQ3EFKKMOVPXPXIOSJY6FGSZEFFRDRSMGXEKWLF2Y7FO6X72XW2LXJD";
const G_HEX =
  "4743513345464b4b4d4f5650585058494f534a59364647535a454646524452534d4758454b574c46325937464f365837325857324c584a44";
const FORWARDER = "3de86ac50b47eaf2840fe23e48179551660fd1072fba6f445d4a6bd7af4ab93e";
const OTHER = "11".repeat(32);
const word = (n: number) => n.toString(16).padStart(64, "0");

function message(change: Record<string, string> = {}): Hex {
  const fields = {
    version: "00000001",
    sourceDomain: "00000000",
    destinationDomain: "0000001b",
    nonce: "ab".repeat(32),
    sender: "0000000000000000000000008fe6b999dc680ccfdd5bf7eb0974218be2542daa",
    recipient: "da6f9ee0786c812344d82817ef19b648b4af120f8bd10bf658e6b99eacff24b8",
    destinationCaller: FORWARDER,
    finality: "000003e8000003e8",
    bodyVersion: "00000001",
    burnToken: "0000000000000000000000001c7d4b196cb0c7b01d743fbc6116a902379c7238",
    mintRecipient: FORWARDER,
    amount: word(5_000_000),
    messageSender: "22".repeat(32),
    maxFee: word(600),
    feeExecuted: word(500),
    expirationBlock: word(1),
    hookData: `${"00".repeat(28)}00000038${G_HEX}`,
    ...change,
  };
  return `0x${Object.values(fields).join("")}`;
}

const HASH = `0x${"3".repeat(64)}`;
const attested = (change?: Record<string, string>, mintTxHash?: string): Attested => ({
  message: message(change),
  attestation: "0xaa",
  ...(mintTxHash ? { mintTxHash } : {}),
});

function deps(over: Partial<MintDeps> = {}) {
  const used = new Set<string>();
  let lane: Promise<unknown> = Promise.resolve();
  const io = {
    attest: vi.fn(async () => attested()),
    isMinted: vi.fn(async (nonce: Hex) => used.has(nonce)),
    canReceive: vi.fn(async (recipient: string) => void recipient),
    mint: vi.fn(async (m: Hex) => {
      await new Promise((r) => setTimeout(r, 5));
      used.add(`0x${m.slice(26, 90)}`);
      return "mint-hash";
    }),
    serial: <T>(fn: () => Promise<T>): Promise<T> => {
      const run = lane.then(fn, fn);
      lane = run.catch(() => undefined);
      return run;
    },
    hashes: new Map<string, string>(),
    ...over,
  };
  return { io, used };
}

const done = { status: "done", recipient: G, arrived: "4999500" };

describe("mintBurn", () => {
  it("mints an attested burn and says what arrived", async () => {
    const { io } = deps();
    await expect(mintBurn(HASH, io)).resolves.toEqual({ ...done, mintHash: "mint-hash" });
    expect(io.canReceive).toHaveBeenCalledWith(G);
    expect(io.mint).toHaveBeenCalledWith(message(), "0xaa");
  });

  it.each(["not_found", "pending", "timeout"] as const)(
    "answers pending on %s",
    async (problem) => {
      const { io } = deps({
        attest: vi.fn(async () => {
          throw new IrisError(problem, "no");
        }),
      });
      await expect(mintBurn(HASH, io)).resolves.toEqual({ status: "pending" });
      expect(io.mint).not.toHaveBeenCalled();
    },
  );

  it.each(["http", "bad_response"] as const)("says try later on Iris %s", async (problem) => {
    const { io } = deps({
      attest: vi.fn(async () => {
        throw new IrisError(problem, "no");
      }),
    });
    await expect(mintBurn(HASH, io)).rejects.toMatchObject({ status: 503 });
  });

  it("answers done for a minted burn, with the hash Iris saw, and mints nothing", async () => {
    const { io, used } = deps({ attest: vi.fn(async () => attested({}, "seen")) });
    used.add(`0x${"ab".repeat(32)}`);
    await expect(mintBurn(HASH, io)).resolves.toEqual({ ...done, mintHash: "seen" });
    expect(io.mint).not.toHaveBeenCalled();
    expect(io.canReceive).not.toHaveBeenCalled();
  });

  it("remembers its own mint hash for the next request", async () => {
    const { io } = deps();
    await mintBurn(HASH, io);
    await expect(mintBurn(HASH, io)).resolves.toEqual({ ...done, mintHash: "mint-hash" });
    expect(io.mint).toHaveBeenCalledTimes(1);
  });

  it("pays for one mint when two requests arrive together", async () => {
    const { io } = deps();
    const both = await Promise.all([mintBurn(HASH, io), mintBurn(HASH, io)]);
    expect(both).toEqual([
      { ...done, mintHash: "mint-hash" },
      { ...done, mintHash: "mint-hash" },
    ]);
    expect(io.mint).toHaveBeenCalledTimes(1);
  });

  it("takes exactly the cap and refuses one unit more", async () => {
    const at = deps({ attest: vi.fn(async () => attested({ amount: word(200_000_000) })) });
    await expect(mintBurn(HASH, at.io)).resolves.toMatchObject({ status: "done" });
    const over = deps({ attest: vi.fn(async () => attested({ amount: word(200_000_001) })) });
    await expect(mintBurn(HASH, over.io)).rejects.toThrow("above this app's limit");
    expect(over.io.mint).not.toHaveBeenCalled();
  });

  it.each([
    ["source domain", { sourceDomain: "00000006" }],
    ["destination", { destinationDomain: "00000005" }],
    ["mintRecipient", { mintRecipient: OTHER }],
    ["destinationCaller", { destinationCaller: OTHER }],
  ])("refuses a wrong %s without touching the chain", async (_, change) => {
    const { io } = deps({ attest: vi.fn(async () => attested(change)) });
    await expect(mintBurn(HASH, io)).rejects.toMatchObject({ status: 400 });
    expect(io.isMinted).not.toHaveBeenCalled();
    expect(io.mint).not.toHaveBeenCalled();
  });

  it("refuses a recipient that cannot be paid, before minting", async () => {
    const { io } = deps({
      canReceive: vi.fn(async () => {
        throw new MintRefused(409, "no USDC trustline");
      }),
    });
    await expect(mintBurn(HASH, io)).rejects.toThrow("trustline");
    expect(io.mint).not.toHaveBeenCalled();
  });

  it("answers done when someone else's mint got there first", async () => {
    let minted = false;
    const { io } = deps({
      isMinted: vi.fn(async () => minted),
      mint: vi.fn(async () => {
        minted = true;
        throw new Error("Error(Contract, #6908)");
      }),
    });
    await expect(mintBurn(HASH, io)).resolves.toEqual({ ...done, mintHash: null });
  });

  it("explains an expired attestation and passes other failures on", async () => {
    const expired = deps({
      mint: vi.fn(async () => {
        throw new Error("the attestation expired: request a new one");
      }),
    });
    await expect(mintBurn(HASH, expired.io)).rejects.toMatchObject({ status: 409 });
    const broken = deps({
      mint: vi.fn(async () => {
        throw new Error("socket closed");
      }),
    });
    await expect(mintBurn(HASH, broken.io)).rejects.toThrow("socket closed");
  });
});

describe("mintSigner", () => {
  const address = Keypair.random().publicKey();
  const forwarder = "CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ";
  const envelope = (contract: string, fn: string, fee: string) =>
    new TransactionBuilder(new Account(address, "1"), {
      fee,
      networkPassphrase: TESTNET.passphrase,
    })
      .addOperation(new Contract(contract).call(fn))
      .setTimeout(60)
      .build()
      .toXDR();
  const op = () => ({
    address,
    signTransaction: vi.fn(async () => ({ signedTxXdr: "signed" })),
  });

  it("signs a mint on the forwarder within the ceiling", async () => {
    const signer = mintSigner(op());
    const xdr = envelope(forwarder, "mint_and_forward", "10000000");
    await expect(signer.signTransaction(xdr)).resolves.toEqual({ signedTxXdr: "signed" });
  });

  it.each([
    ["a higher bid", forwarder, "mint_and_forward", "10000001"],
    ["another function", forwarder, "rescue_sep41", "100"],
    ["another contract", StrKey.encodeContract(Buffer.alloc(32, 1)), "mint_and_forward", "100"],
  ])("refuses %s without signing", (_, contract, fn, fee) => {
    const signer = op();
    expect(() => mintSigner(signer).signTransaction(envelope(contract, fn, fee))).toThrow(
      "will not sign",
    );
    expect(signer.signTransaction).not.toHaveBeenCalled();
  });
});
