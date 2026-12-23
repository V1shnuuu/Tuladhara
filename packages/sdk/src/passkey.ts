// Passkey smart wallets (ADR-007): the sender's account is a `passkey_wallet`
// contract that checks a WebAuthn (P-256) assertion in `__check_auth`. The
// operator deploys it, is the source of every transaction it signs, and pays
// the fees, so the sender needs no seed phrase and no XLM.
//
// This module holds what both sides share; the browser's WebAuthn calls live
// in the web app.

import {
  Address,
  authorizeEntry,
  BASE_FEE,
  type contract,
  Contract,
  nativeToScVal,
  Operation,
  rpc,
  scValToNative,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { unwrapResult, type Signer } from "./chain.js";
import { asContractError, asPasskeyError } from "./errors.js";
import type { NetworkConfig } from "./network.js";
import { coSign, sendAndWaitResult } from "./sponsor.js";

/** A WebAuthn assertion, with the signature already as raw r || s in low-S form. */
export interface PasskeyAssertion {
  authenticatorData: Uint8Array;
  clientDataJSON: Uint8Array;
  signature: Uint8Array;
}

/** Ask the passkey to sign `payload` (navigator.credentials.get with it as the challenge). */
export type PasskeySign = (payload: Uint8Array) => Promise<PasskeyAssertion>;

// ---- encoding ---------------------------------------------------------------

const P256_N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

const toBig = (b: Uint8Array): bigint => b.reduce((n, x) => (n << 8n) | BigInt(x), 0n);
function to32(n: bigint): Uint8Array {
  const out = new Uint8Array(32);
  for (let i = 31; i >= 0; i--, n >>= 8n) out[i] = Number(n & 0xffn);
  return out;
}

/**
 * A WebAuthn ECDSA signature is DER: SEQUENCE { INTEGER r, INTEGER s }.
 * Soroban's secp256r1_verify takes raw r || s with s in the lower half.
 */
export function derToLowS(der: Uint8Array): Uint8Array {
  let i = 0;
  const expect = (tag: number) => {
    if (der[i++] !== tag) throw new Error("not a DER ECDSA signature");
  };
  const length = () => {
    let len = der[i++] ?? 0;
    if (len & 0x80) {
      const bytes = len & 0x7f;
      len = 0;
      for (let k = 0; k < bytes; k++) len = (len << 8) | (der[i++] ?? 0);
    }
    return len;
  };
  expect(0x30);
  length();
  expect(0x02);
  const rLen = length();
  const r = toBig(der.subarray(i, (i += rLen)));
  expect(0x02);
  const sLen = length();
  let s = toBig(der.subarray(i, (i += sLen)));
  if (s > P256_N / 2n) s = P256_N - s;
  const out = new Uint8Array(64);
  out.set(to32(r), 0);
  out.set(to32(s), 32);
  return out;
}

/**
 * The 65-byte uncompressed P-256 point (0x04 || x || y) at the end of the
 * SubjectPublicKeyInfo that `AuthenticatorAttestationResponse.getPublicKey()` returns.
 */
export function p256PointFromSpki(spki: Uint8Array): Uint8Array {
  const point = spki.subarray(spki.length - 65);
  if (point.length !== 65 || point[0] !== 0x04) throw new Error("not an uncompressed P-256 key");
  return Uint8Array.from(point);
}

/** The wallet's `Signature` struct as Soroban expects it (fields in key order). */
export function passkeySignatureScVal(a: PasskeyAssertion): xdr.ScVal {
  return nativeToScVal(
    {
      authenticator_data: a.authenticatorData,
      client_data_json: a.clientDataJSON,
      signature: a.signature,
    },
    {
      type: {
        authenticator_data: ["symbol", "bytes"],
        client_data_json: ["symbol", "bytes"],
        signature: ["symbol", "bytes"],
      },
    },
  );
}

// ---- browser side: sign a sponsored call -------------------------------------

/**
 * Sign every authorization `wallet` must give in `tx` with the passkey, then
 * simulate again so the resources cover `__check_auth`. `tx` must have been
 * built with the sponsor (operator) as its source. Returns the transaction
 * for the sponsor to sign as source and submit.
 */
export async function signWithPasskey<T>(
  tx: contract.AssembledTransaction<T>,
  wallet: string,
  sign: PasskeySign,
): Promise<string> {
  const sim = tx.simulation;
  if (sim && rpc.Api.isSimulationError(sim)) throw asContractError(new Error(sim.error));
  unwrapResult(tx.result);
  if (tx.needsNonInvokerSigningBy().includes(wallet)) {
    await tx.signAuthEntries({
      address: wallet,
      authorizeEntry: (entry, _signer, validUntil, passphrase) =>
        authorizeEntry(
          entry,
          async (_preimage: unknown, payload?: Uint8Array) => {
            if (!payload) throw new Error("no payload to sign");
            return { signatureScVal: passkeySignatureScVal(await sign(payload)), address: wallet };
          },
          validUntil,
          passphrase,
        ),
    });
    await tx.simulate();
    const again = tx.simulation;
    if (again && rpc.Api.isSimulationError(again))
      throw asPasskeyError(new Error(again.error), wallet);
  }
  if (!tx.built) throw new Error("transaction was not built");
  return tx.built.toXDR();
}

// ---- operator side ------------------------------------------------------------

async function invoke(
  net: NetworkConfig,
  operator: Signer,
  op: xdr.Operation,
): Promise<{ hash: string; returnValue: xdr.ScVal | undefined }> {
  const server = new rpc.Server(net.rpcUrl);
  const source = await server.getAccount(operator.address);
  const tx = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: net.passphrase })
    .addOperation(op)
    .setTimeout(60)
    .build();
  const prepared = await server.prepareTransaction(tx);
  return sendAndWaitResult(net, await coSign(net, prepared, operator));
}

const hexBytes = (hex: string): Uint8Array =>
  Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16));

/** Deploy a passkey wallet for `publicKey` (65 bytes), salted by it. Returns the wallet's C-address. */
export async function deployPasskeyWallet(
  net: NetworkConfig,
  wasmHash: string,
  operator: Signer,
  publicKey: Uint8Array,
  salt: Uint8Array,
): Promise<{ hash: string; wallet: string }> {
  const { hash, returnValue } = await invoke(
    net,
    operator,
    Operation.createCustomContract({
      address: new Address(operator.address),
      wasmHash: hexBytes(wasmHash),
      salt,
      constructorArgs: [nativeToScVal(publicKey, { type: "bytes" })],
    }),
  );
  if (!returnValue) throw new Error("deploy returned no address");
  return { hash, wallet: String(scValToNative(returnValue)) };
}

/** Transfer `amount` stroops of a Stellar asset contract token from the operator to `to`. */
export async function transferToken(
  net: NetworkConfig,
  token: string,
  operator: Signer,
  to: string,
  amount: bigint,
): Promise<string> {
  const op = new Contract(token).call(
    "transfer",
    nativeToScVal(operator.address, { type: "address" }),
    nativeToScVal(to, { type: "address" }),
    nativeToScVal(amount, { type: "i128" }),
  );
  return (await invoke(net, operator, op)).hash;
}

/** A token balance, read by simulation. */
export async function tokenBalance(
  net: NetworkConfig,
  token: string,
  holder: string,
  reader: string,
): Promise<bigint> {
  const server = new rpc.Server(net.rpcUrl);
  const source = await server.getAccount(reader);
  const tx = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: net.passphrase })
    .addOperation(new Contract(token).call("balance", nativeToScVal(holder, { type: "address" })))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result)
    throw new Error("could not read the balance");
  return BigInt(scValToNative(sim.result.retval) as bigint);
}

/** The sha256 of the wasm a contract runs, hex. */
export async function contractWasmHash(net: NetworkConfig, contractId: string): Promise<string> {
  const wasm = await new rpc.Server(net.rpcUrl).getContractWasmByContractId(contractId);
  const digest = await crypto.subtle.digest("SHA-256", Uint8Array.from(wasm));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
