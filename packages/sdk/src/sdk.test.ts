import { describe, expect, it } from "vitest";
import {
  asContractError,
  ContractError,
  contractErrorCode,
  fromStroops,
  toStroops,
  unwrapResult,
} from "./index.js";

describe("USDC amounts", () => {
  it("converts decimal text exactly", () => {
    expect(toStroops("12.5")).toBe(125_000_000n);
    expect(toStroops("0.0000001")).toBe(1n);
    expect(toStroops("200")).toBe(2_000_000_000n);
    expect(toStroops(0.1 + 0.2)).toBe(3_000_000n); // no float drift
  });

  it("truncates beyond 7 decimals and rejects junk", () => {
    expect(toStroops("1.123456789")).toBe(11_234_567n);
    expect(() => toStroops("-1")).toThrow(RangeError);
    expect(() => toStroops("1e3")).toThrow(RangeError);
  });

  it("formats stroops back", () => {
    expect(fromStroops(125_000_000n)).toBe("12.5000000");
    expect(fromStroops(1n)).toBe("0.0000001");
    expect(fromStroops(-5n)).toBe("-0.0000005");
  });
});

describe("contract errors", () => {
  it("finds the code in simulation output", () => {
    expect(contractErrorCode(new Error("HostError: Error(Contract, #106)\n..."))).toBe(106);
    expect(contractErrorCode("nothing here")).toBeNull();
  });

  it("maps a known code to a plain message", () => {
    const e = asContractError(new Error("Error(Contract, #306)"));
    expect(e).toBeInstanceOf(ContractError);
    expect((e as ContractError).name).toBe("ContractError");
    expect((e as ContractError).message).toMatch(/quote expired/i);
  });

  it("leaves other errors alone", () => {
    const original = new Error("socket hang up");
    expect(asContractError(original)).toBe(original);
  });

  it("unwraps contract Results by error name", () => {
    const ok = { isErr: () => false, unwrap: () => 5n, unwrapErr: () => ({ message: "" }) };
    expect(unwrapResult(ok)).toBe(5n);
    const err = { isErr: () => true, unwrap: () => 0, unwrapErr: () => ({ message: "BadState" }) };
    expect(() => unwrapResult(err)).toThrow(expect.objectContaining({ code: 301 }) as Error);
    // NotFound is 205 in receipts and 315 in remittance: the range decides.
    const notFound = {
      isErr: () => true,
      unwrap: () => 0,
      unwrapErr: () => ({ message: "NotFound" }),
    };
    expect(() => unwrapResult(notFound, [201, 299])).toThrow(
      expect.objectContaining({ code: 205 }) as Error,
    );
    expect(unwrapResult("plain")).toBe("plain");
  });
});
