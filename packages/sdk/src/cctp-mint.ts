// The Stellar half of a CCTP transfer: CctpForwarder.mint_and_forward. Anyone
// may submit it, and only the recipient in the burn's hook data is paid.
//   https://developers.circle.com/cctp/references/stellar-contracts

import {
  Account,
  BASE_FEE,
  Contract,
  Keypair,
  nativeToScVal,
  rpc,
  scValToNative,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { CCTP, hexToBytes, validateMessage, type Hex } from "./cctp.js";
import type { Signer } from "./chain.js";
import { TESTNET } from "./network.js";
import { submitOperation } from "./sponsor.js";

const bytes = (hex: Hex) => nativeToScVal(hexToBytes(hex), { type: "bytes" });

/** Mint the USDC on Stellar testnet and forward it. `payer` pays the fee. Returns the hash. */
export async function mintAndForward(
  message: Hex,
  attestation: Hex,
  payer: Signer,
): Promise<string> {
  validateMessage(message);
  const op = new Contract(CCTP.stellar.forwarder).call(
    "mint_and_forward",
    bytes(message),
    bytes(attestation),
  );
  try {
    return (await submitOperation(TESTNET, payer, op)).hash;
  } catch (e) {
    // MessageExpired: a fast attestation lasts about a day.
    if (/Error\(Contract, #7117\)/.test(e instanceof Error ? e.message : String(e)))
      throw new Error("the attestation expired: request a new one with POST /v2/reattest/{nonce}", {
        cause: e,
      });
    throw e;
  }
}

/** Whether the message with this nonce has been minted. Read by simulation; signs nothing. */
export async function isMinted(nonce: Hex): Promise<boolean> {
  const server = new rpc.Server(TESTNET.rpcUrl);
  // A simulation needs a source address, not an account that exists.
  const source = new Account(Keypair.random().publicKey(), "0");
  const tx = new TransactionBuilder(source, {
    fee: BASE_FEE,
    networkPassphrase: TESTNET.passphrase,
  })
    .addOperation(new Contract(CCTP.stellar.messageTransmitter).call("is_nonce_used", bytes(nonce)))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result)
    throw new Error("could not read whether the burn was already minted");
  return scValToNative(sim.result.retval) === true;
}
