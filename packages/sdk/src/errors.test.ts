import { describe, expect, it } from "vitest";
import { asContractError, asPasskeyError, ContractError } from "./errors.js";

const wallet = `C${"A".repeat(55)}`;
const escrow = `C${"B".repeat(55)}`;

/** A simulation error as the RPC reports it: the failing frames are listed in the event log. */
const authFailure = (account: string, code: number) =>
  new Error(
    `HostError: Error(Auth, InvalidAction)\n\nEvent log (newest first):\n` +
      `   0: [Diagnostic Event] topics:[error, Error(Auth, InvalidAction)], ` +
      `data:["failed account authentication with error", ${account}, Error(Contract, #${code})]`,
  );
const invoked = (code: number) => new Error(`HostError: Error(Contract, #${code}) from ${escrow}`);

const messageOf = (e: unknown) => (e as ContractError).message;

describe("errors from a passkey-signed call", () => {
  it("names the wallet's own failure", () => {
    const e = asPasskeyError(authFailure(wallet, 403), wallet);
    expect(e).toMatchObject({ code: 403, contractName: "ChallengeMismatch" });
    expect(messageOf(asPasskeyError(authFailure(wallet, 404), wallet))).toMatch(/too long/);
  });

  it("stays neutral when the origin is not this wallet's signature check", () => {
    for (const error of [invoked(403), authFailure(escrow, 403)])
      expect(messageOf(asPasskeyError(error, wallet))).toBe(
        "A contract refused this step, so nothing was sent.",
      );
  });

  it("leaves the escrow agent's meaning elsewhere, and other codes alone", () => {
    expect(asContractError(invoked(403))).toMatchObject({ contractName: "NotBound" });
    expect(asPasskeyError(invoked(306), wallet)).toMatchObject({ contractName: "QuoteExpired" });
  });
});
