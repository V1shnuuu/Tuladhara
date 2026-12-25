// An in-process EVM with ReceiptProof and a mock gateway deployed. No node, no network.
import { Common, Hardfork, Mainnet } from "@ethereumjs/common";
import { createEVM } from "@ethereumjs/evm";
import { createAddressFromString, hexToBytes } from "@ethereumjs/util";
import {
  bytesToHex,
  decodeErrorResult,
  decodeFunctionResult,
  encodeDeployData,
  encodeFunctionData,
  keccak256,
  stringToHex,
  type Abi,
} from "viem";
import { compile } from "./compile.js";

export const SOURCE_CHAIN = "stellar-2026-q1-2";
export const SOURCE_ADDRESS = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM";

const caller = createAddressFromString("0x1111111111111111111111111111111111111111");
const proofSource = compile("contracts/ReceiptProof.sol", "ReceiptProof");
const gatewaySource = compile("contracts/test/MockGateway.sol", "MockGateway");
export const abi = proofSource.abi as Abi;
const gatewayAbi = gatewaySource.abi as Abi;

export async function deploy() {
  const common = new Common({ chain: Mainnet, hardfork: Hardfork.Prague });
  const evm = await createEVM({ common });

  async function create(data: `0x${string}`) {
    const { createdAddress, execResult } = await evm.runCall({
      caller,
      data: hexToBytes(data),
      gasLimit: 10_000_000n,
    });
    if (execResult.exceptionError || !createdAddress) throw new Error("deployment failed");
    return createdAddress;
  }

  /** Runs one call, keeping its state changes. A revert is thrown under its Solidity error name. */
  async function call(to: typeof caller, contractAbi: Abi, data: `0x${string}`) {
    const { execResult } = await evm.runCall({
      caller,
      to,
      data: hexToBytes(data),
      gasLimit: 10_000_000n,
    });
    const returned = bytesToHex(execResult.returnValue);
    if (execResult.exceptionError) {
      if (returned === "0x") throw new Error("reverted without a reason");
      throw new Error(decodeErrorResult({ abi: contractAbi, data: returned }).errorName);
    }
    return { returned, logs: execResult.logs ?? [], gas: execResult.executionGasUsed };
  }

  const gateway = await create(gatewaySource.bytecode);
  const proof = await create(
    encodeDeployData({
      abi,
      bytecode: proofSource.bytecode,
      args: [gateway.toString(), SOURCE_CHAIN, SOURCE_ADDRESS],
    }),
  );
  let commands = 0;

  /** What Axelar does: approve on the gateway, then call execute. `approve: false` skips the first. */
  async function execute(
    payload: `0x${string}`,
    { chain = SOURCE_CHAIN, source = SOURCE_ADDRESS, approve = true } = {},
  ) {
    const commandId = stringToHex(`command-${++commands}`, { size: 32 });
    if (approve) {
      await call(
        gateway,
        gatewayAbi,
        encodeFunctionData({
          abi: gatewayAbi,
          functionName: "approve",
          args: [commandId, chain, source, proof.toString(), keccak256(payload)],
        }),
      );
    }
    return call(
      proof,
      abi,
      encodeFunctionData({
        abi,
        functionName: "execute",
        args: [commandId, chain, source, payload],
      }),
    );
  }

  async function getReceipt(id: bigint) {
    const data = encodeFunctionData({ abi, functionName: "getReceipt", args: [id] });
    const { returned } = await call(proof, abi, data);
    return decodeFunctionResult({ abi, functionName: "getReceipt", data: returned });
  }

  return { execute, getReceipt };
}
