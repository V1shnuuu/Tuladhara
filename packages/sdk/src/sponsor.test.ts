import {
  Account,
  Asset,
  BASE_FEE,
  Contract,
  Keypair,
  nativeToScVal,
  Operation,
  SorobanDataBuilder,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import {
  checkSponsoredAccount,
  contractCall,
  feeBump,
  keypairSigner,
  rebuildForSource,
  SponsorRefused,
  sponsoredAccountTx,
  TESTNET,
} from "./index.js";

const sponsor = Keypair.random();
const family = Keypair.random();
const source = () => new Account(sponsor.publicKey(), "100");
const signed = (tx: { sign(k: Keypair): void; toXDR(): string }, k: Keypair) => {
  tx.sign(k);
  return tx.toXDR();
};

describe("sponsored account creation", () => {
  it("accepts exactly what sponsoredAccountTx builds", () => {
    const tx = sponsoredAccountTx(TESTNET, source(), family.publicKey());
    const { account } = checkSponsoredAccount(TESTNET, signed(tx, family), sponsor.publicKey());
    expect(account).toBe(family.publicKey());
  });

  it("refuses another source, extra operations, a balance, or no time limit", () => {
    const other = Keypair.random();
    const fromOther = sponsoredAccountTx(
      TESTNET,
      new Account(other.publicKey(), "1"),
      family.publicKey(),
    );
    expect(() => checkSponsoredAccount(TESTNET, fromOther.toXDR(), sponsor.publicKey())).toThrow(
      SponsorRefused,
    );

    const build = (
      extra: (b: TransactionBuilder) => TransactionBuilder,
      balance = "0",
      timeout = 60,
    ) =>
      extra(
        new TransactionBuilder(source(), { fee: BASE_FEE, networkPassphrase: TESTNET.passphrase })
          .addOperation(
            Operation.beginSponsoringFutureReserves({ sponsoredId: family.publicKey() }),
          )
          .addOperation(
            Operation.createAccount({ destination: family.publicKey(), startingBalance: balance }),
          )
          .addOperation(Operation.endSponsoringFutureReserves({ source: family.publicKey() })),
      )
        .setTimeout(timeout)
        .build()
        .toXDR();
    const drain = (b: TransactionBuilder) =>
      b.addOperation(
        Operation.payment({
          destination: family.publicKey(),
          asset: Asset.native(),
          amount: "1000",
        }),
      );
    expect(() =>
      checkSponsoredAccount(
        TESTNET,
        build((b) => b, "5"),
        sponsor.publicKey(),
      ),
    ).toThrow(SponsorRefused);
    expect(() =>
      checkSponsoredAccount(
        TESTNET,
        build((b) => b, "0", 0),
        sponsor.publicKey(),
      ),
    ).toThrow(SponsorRefused);
    expect(() =>
      checkSponsoredAccount(
        TESTNET,
        build((b) => b, "0", 86_400),
        sponsor.publicKey(),
      ),
    ).toThrow(SponsorRefused);
    expect(() => checkSponsoredAccount(TESTNET, build(drain), sponsor.publicKey())).toThrow(
      SponsorRefused,
    );
  });

  it("refuses something that is not a transaction", () => {
    expect(() => checkSponsoredAccount(TESTNET, "AAAA", sponsor.publicKey())).toThrow(
      SponsorRefused,
    );
  });
});

describe("sponsored contract calls", () => {
  const remittance = new Contract("CCKZYKGKLOWRGT7AEGPFJESS6I5XN3EZXXLVSS3VFIL77Y23IKE4HTUL");
  const attest = () =>
    new TransactionBuilder(new Account(family.publicKey(), "5"), {
      fee: "250000",
      networkPassphrase: TESTNET.passphrase,
    })
      .addOperation(
        remittance.call(
          "attest_delivery",
          nativeToScVal(family.publicKey(), { type: "address" }),
          nativeToScVal(13n, { type: "u64" }),
          nativeToScVal(6737n, { type: "i128" }),
        ),
      )
      .setTimeout(60)
      .build();

  it("reads the contract, function and arguments", () => {
    const { call } = contractCall(TESTNET, attest().toXDR());
    expect(call).toMatchObject({
      source: family.publicKey(),
      contract: remittance.contractId(),
      fn: "attest_delivery",
      args: [family.publicKey(), 13n, 6737n],
      fee: 250000n,
      sourceAuth: false,
      authorizers: [],
    });
  });

  it("refuses classic operations", () => {
    const tx = sponsoredAccountTx(TESTNET, source(), family.publicKey());
    expect(() => contractCall(TESTNET, tx.toXDR())).toThrow(SponsorRefused);
  });

  it("rebuilds a call for a newer sponsor sequence, keeping operation, resources and fee", () => {
    const original = new TransactionBuilder(new Account(sponsor.publicKey(), "41"), {
      fee: "100",
      networkPassphrase: TESTNET.passphrase,
    })
      .addOperation(remittance.call("refund_unpaid", nativeToScVal(13n, { type: "u64" })))
      .setSorobanData(new SorobanDataBuilder().setResourceFee(250_000n).build())
      .setTimeout(60)
      .build();
    const rebuilt = rebuildForSource(TESTNET, original, new Account(sponsor.publicKey(), "57"));
    expect(rebuilt.sequence).toBe("58");
    expect(rebuilt.fee).toBe(original.fee);
    expect(contractCall(TESTNET, rebuilt.toXDR()).call.fn).toBe("refund_unpaid");
  });

  it("wraps the call in a fee bump paid and signed by the sponsor", async () => {
    const inner = attest();
    inner.sign(family);
    const bump = await feeBump(TESTNET, inner, keypairSigner(sponsor, TESTNET.passphrase));
    expect(bump.feeSource).toBe(sponsor.publicKey());
    const hex = (h: Uint8Array) => Buffer.from(h).toString("hex");
    expect(hex(bump.innerTransaction.hash())).toBe(hex(inner.hash()));
    expect(bump.signatures).toHaveLength(1);
    expect(BigInt(bump.fee)).toBeGreaterThanOrEqual(BigInt(inner.fee));
  });
});
