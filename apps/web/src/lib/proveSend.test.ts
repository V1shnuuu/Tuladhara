import {
  Account,
  Address,
  Keypair,
  nativeToScVal,
  Operation,
  StrKey,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { AXELAR, keypairSigner, TESTNET } from "@tuladhara/sdk";
import { describe, expect, it, vi } from "vitest";
import { Budget, certainlyNotSent } from "./guard";
import {
  MAX_PROOF_GAS,
  proveReceipt,
  ProveRefused,
  proveSigner,
  RESEND_AFTER_MS,
  type Attempt,
  type ProveDeps,
} from "./proveSend";

const GAS = 900_000n;

function deps(over: Partial<ProveDeps> = {}) {
  const clock = { at: 1_000_000 };
  let lane: Promise<unknown> = Promise.resolve();
  let n = 0;
  const io = {
    proven: vi.fn(async (id: bigint) => id === 2n),
    receiptExists: vi.fn(async (id: bigint) => id < 100n),
    failed: vi.fn(async (hash: string) => (void hash, false)),
    gas: vi.fn(async () => GAS),
    send: vi.fn(async (_: bigint, __: bigint, signed: (hash: string) => void) => {
      signed(`hash-${++n}`);
      await new Promise((r) => setTimeout(r, 5));
    }),
    certainlyNotSent,
    serial: <T>(fn: () => Promise<T>): Promise<T> => {
      const run = lane.then(fn, fn);
      lane = run.catch(() => undefined);
      return run;
    },
    budget: new Budget(50_000_000n, 3_600_000, () => clock.at),
    sends: new Map<string, Attempt>(),
    now: () => clock.at,
    ...over,
  };
  return { io, clock };
}

const sent = (hash: string, confirmed = true) => ({ status: "sent", hash, confirmed });
const lost = vi.fn(async (_: bigint, __: bigint, signed: (hash: string) => void) => {
  signed("hash-lost");
  throw new Error("transaction hash-lost was not confirmed in time");
});

describe("proveReceipt", () => {
  it("sends a receipt Ethereum does not hold", async () => {
    const { io } = deps();
    await expect(proveReceipt(11n, io)).resolves.toEqual(sent("hash-1"));
    expect(io.send).toHaveBeenCalledWith(11n, GAS, expect.any(Function));
  });

  it("spends nothing on one already there", async () => {
    const { io } = deps();
    await expect(proveReceipt(2n, io)).resolves.toEqual({ status: "proven" });
    expect(io.gas).not.toHaveBeenCalled();
    expect(io.send).not.toHaveBeenCalled();
  });

  it("refuses an id with no receipt", async () => {
    const { io } = deps();
    await expect(proveReceipt(999n, io)).rejects.toMatchObject({ status: 404 });
    expect(io.send).not.toHaveBeenCalled();
  });

  it("spends nothing when Ethereum cannot be read", async () => {
    const { io } = deps({ proven: async () => Promise.reject(new Error("rpc down")) });
    await expect(proveReceipt(11n, io)).rejects.toThrow("rpc down");
    expect(io.send).not.toHaveBeenCalled();
  });

  it("sends once for requests that arrive together", async () => {
    const { io } = deps();
    const answers = await Promise.all([1, 2, 3].map(() => proveReceipt(11n, io)));
    expect(answers).toEqual([sent("hash-1"), sent("hash-1"), sent("hash-1")]);
    expect(io.send).toHaveBeenCalledTimes(1);
  });

  it("answers a repeat with the same hash until the window has passed", async () => {
    const { io, clock } = deps();
    await proveReceipt(11n, io);
    clock.at += RESEND_AFTER_MS - 1;
    await expect(proveReceipt(11n, io)).resolves.toEqual(sent("hash-1"));
    clock.at += 1;
    await expect(proveReceipt(11n, io)).resolves.toEqual(sent("hash-2"));
  });

  it("allows one early resend after Axelar reports an error", async () => {
    const { io, clock } = deps({ failed: vi.fn(async () => true) });
    await proveReceipt(11n, io);
    await expect(proveReceipt(11n, io)).resolves.toEqual(sent("hash-2"));
    await expect(proveReceipt(11n, io)).resolves.toEqual(sent("hash-2"));
    expect(io.send).toHaveBeenCalledTimes(2);
    clock.at += RESEND_AFTER_MS;
    await expect(proveReceipt(11n, io)).resolves.toEqual(sent("hash-3"));
  });

  it("replaces a failed send once when two requests see it fail together", async () => {
    const { io } = deps({ failed: vi.fn(async () => true) });
    await proveReceipt(11n, io);
    const answers = await Promise.all([proveReceipt(11n, io), proveReceipt(11n, io)]);
    expect(answers).toEqual([sent("hash-2"), sent("hash-2")]);
    expect(io.send).toHaveBeenCalledTimes(2);
  });

  it("does not hold the operator's lane while Axelarscan is slow", async () => {
    let answer: (gas: bigint) => void = () => undefined;
    const { io } = deps({ gas: () => new Promise<bigint>((r) => (answer = r)) });
    const proof = proveReceipt(11n, io);
    await expect(io.serial(async () => "a payment step")).resolves.toBe("a payment step");
    answer(GAS);
    await expect(proof).resolves.toEqual(sent("hash-1"));
  });

  it("does not send again after an unknown outcome", async () => {
    lost.mockClear();
    const { io } = deps({ send: lost });
    await expect(proveReceipt(11n, io)).resolves.toEqual(sent("hash-lost", false));
    await expect(proveReceipt(11n, io)).resolves.toEqual(sent("hash-lost", false));
    expect(lost).toHaveBeenCalledTimes(1);
  });

  it.each(["the network refused the transaction (ERROR)", "transaction ab12 failed"])(
    "forgets a send that certainly did not happen: %s",
    async (message) => {
      let fail = true;
      const { io } = deps({
        send: vi.fn(async (_, __, signed) => {
          signed("hash");
          if (fail) throw new Error(message);
        }),
        budget: new Budget(GAS, 3_600_000),
      });
      await expect(proveReceipt(11n, io)).rejects.toThrow(message);
      fail = false;
      await expect(proveReceipt(11n, io)).resolves.toEqual(sent("hash"));
    },
  );

  it("gives back the budget when nothing was signed", async () => {
    let fail = true;
    const { io } = deps({
      send: vi.fn(async (_, __, signed) => {
        if (fail) throw new ProveRefused(503, "out of fees");
        signed("hash");
      }),
      budget: new Budget(GAS, 3_600_000),
    });
    await expect(proveReceipt(11n, io)).rejects.toThrow("out of fees");
    fail = false;
    await expect(proveReceipt(11n, io)).resolves.toEqual(sent("hash"));
  });

  it.each([MAX_PROOF_GAS + 1n, 0n])("refuses to pay %s", async (gas) => {
    const { io } = deps({ gas: async () => gas });
    await expect(proveReceipt(11n, io)).rejects.toMatchObject({ status: 503 });
    expect(io.send).not.toHaveBeenCalled();
  });

  it("refuses when Axelar gives no price", async () => {
    const { io } = deps({ gas: async () => Promise.reject(new Error("502")) });
    await expect(proveReceipt(11n, io)).rejects.toThrow("did not give a price");
  });

  it("stops at the hour's budget and starts again after it", async () => {
    const { io, clock } = deps({ budget: undefined as never });
    io.budget = new Budget(2n * GAS, 3_600_000, () => clock.at);
    await proveReceipt(11n, io);
    await proveReceipt(12n, io);
    await expect(proveReceipt(13n, io)).rejects.toThrow("allowance");
    expect(io.send).toHaveBeenCalledTimes(2);
    clock.at += 3_600_000;
    await expect(proveReceipt(13n, io)).resolves.toMatchObject({ status: "sent" });
  });
});

// ---- what the operator will sign --------------------------------------------

const keypair = Keypair.random();
const op = keypair.publicKey();
const contract = (byte: number) => StrKey.encodeContract(Buffer.alloc(32, byte));
const to = { sender: contract(1), proof: "0x6aDfd5A4913F2877Fe258BE2f04C06fcfB9Ece2D" };
const { gasService, gasToken } = AXELAR.stellar;
const other = contract(9);
const stranger = Keypair.random().publicKey();

const address = (a: string) => new Address(a).toScVal();
const u64 = (v: bigint) => nativeToScVal(v, { type: "u64" });
const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" });

function node(
  id: string,
  fn: string,
  args: xdr.ScVal[],
  subInvocations: xdr.SorobanAuthorizedInvocation[] = [],
) {
  return new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: new Address(id).toScAddress(),
        functionName: fn,
        args,
      }),
    ),
    subInvocations,
  });
}

/** The tree a simulation of `send` on testnet returns, with any part of it changed. */
function tree(change: Record<string, unknown> = {}) {
  const c = {
    sender: to.sender,
    gas: GAS,
    proof: to.proof,
    chain: AXELAR.ethereum.chain,
    service: gasService,
    token: gasToken,
    paid: GAS,
    moved: GAS,
    receiver: gasService,
    from: op,
    metadata: Buffer.alloc(0),
    extra: [] as xdr.SorobanAuthorizedInvocation[],
    ...change,
  };
  const token = nativeToScVal(
    { address: new Address(c.token), amount: c.paid },
    { type: { address: ["symbol", null], amount: ["symbol", "i128"] } },
  );
  const transfer = node(
    c.token,
    "transfer",
    [address(c.from), address(c.receiver), i128(c.moved)],
    c.extra,
  );
  const pay = node(
    c.service,
    "pay_gas",
    [
      address(c.sender),
      nativeToScVal(c.chain),
      nativeToScVal(c.proof),
      nativeToScVal(Buffer.alloc(416, 7)),
      address(op),
      token,
      nativeToScVal(c.metadata),
    ],
    [transfer],
  );
  return node(c.sender, "send", [address(op), u64(11n), i128(c.gas)], [pay]);
}

const entry = (
  root: xdr.SorobanAuthorizedInvocation,
  credentials = xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
) => new xdr.SorobanAuthorizationEntry({ credentials, rootInvocation: root });

interface Shape {
  contract?: string;
  fn?: string;
  payer?: string;
  id?: bigint;
  gas?: bigint;
  fee?: string;
  source?: string;
  auth?: xdr.SorobanAuthorizationEntry[];
}

function envelope(s: Shape = {}): string {
  return new TransactionBuilder(new Account(s.source ?? op, "1"), {
    fee: s.fee ?? "20000",
    networkPassphrase: TESTNET.passphrase,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: s.contract ?? to.sender,
        function: s.fn ?? "send",
        args: [address(s.payer ?? op), u64(s.id ?? 11n), i128(s.gas ?? GAS)],
        auth: s.auth ?? [entry(tree())],
      }),
    )
    .setTimeout(60)
    .build()
    .toXDR();
}

describe("proveSigner", () => {
  const sign = async (s?: Shape) => {
    const signed = vi.fn();
    const real = keypairSigner(keypair, TESTNET.passphrase);
    const operator = { address: op, signTransaction: vi.fn(real.signTransaction) };
    const signer = proveSigner(operator, 11n, to, signed);
    const result = await signer
      .signTransaction(envelope(s), { networkPassphrase: TESTNET.passphrase })
      .then(
        () => "signed",
        (e: unknown) => (e as Error).message,
      );
    return { result, signed, operator };
  };

  it("signs the gas payment for this receipt and reports the hash", async () => {
    const { result, signed } = await sign();
    expect(result).toBe("signed");
    expect(signed).toHaveBeenCalledWith(expect.stringMatching(/^[0-9a-f]{64}$/));
  });

  const more = node(gasToken, "transfer", [address(op), address(stranger), i128(1n)]);
  it.each<[string, Shape]>([
    ["another contract", { contract: other }],
    ["another function", { fn: "set_destination" }],
    ["another payer", { payer: stranger }],
    ["another receipt", { id: 12n }],
    ["more gas than the cap", { gas: MAX_PROOF_GAS + 1n }],
    ["no gas", { gas: 0n }],
    ["a high fee bid", { fee: "20000000" }],
    ["another source", { source: stranger }],
    ["no authorization", { auth: [] }],
    ["a second authorization", { auth: [entry(tree()), entry(more)] }],
    ["more gas authorized than paid", { auth: [entry(tree({ gas: GAS + 1n }))] }],
    ["a payment to another service", { auth: [entry(tree({ service: other }))] }],
    ["another token", { auth: [entry(tree({ token: other }))] }],
    ["a larger payment", { auth: [entry(tree({ paid: GAS * 2n }))] }],
    ["a larger transfer", { auth: [entry(tree({ moved: GAS * 2n }))] }],
    ["a transfer to someone else", { auth: [entry(tree({ receiver: stranger }))] }],
    ["a transfer from someone else", { auth: [entry(tree({ from: stranger }))] }],
    ["another destination", { auth: [entry(tree({ proof: `0x${"1".repeat(40)}` }))] }],
    ["another chain", { auth: [entry(tree({ chain: "avalanche" }))] }],
    ["metadata", { auth: [entry(tree({ metadata: Buffer.from([1]) }))] }],
    ["a call under the transfer", { auth: [entry(tree({ extra: [more] }))] }],
    ["send with nothing under it", { auth: [entry(node(to.sender, "send", []))] }],
  ])("refuses %s", async (_, shape) => {
    const { result, signed, operator } = await sign(shape);
    expect(result).toBe("The operator will not sign this proof.");
    expect(operator.signTransaction).not.toHaveBeenCalled();
    expect(signed).not.toHaveBeenCalled();
  });
});
