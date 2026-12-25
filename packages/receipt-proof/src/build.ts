// Writes dist/: the ABI and bytecode of ReceiptProof, typed so that viem infers from the ABI.
import { mkdirSync, writeFileSync } from "node:fs";
import { compile } from "./compile.js";

const { abi, bytecode } = compile("contracts/ReceiptProof.sol", "ReceiptProof");
const json = JSON.stringify(abi);
const dist = new URL("../dist/", import.meta.url);
mkdirSync(dist, { recursive: true });
writeFileSync(
  new URL("index.js", dist),
  `export const receiptProofAbi = ${json};\nexport const receiptProofBytecode = "${bytecode}";\n`,
);
writeFileSync(
  new URL("index.d.ts", dist),
  `export declare const receiptProofAbi: ${json};\nexport declare const receiptProofBytecode: \`0x\${string}\`;\n`,
);
console.log(`ReceiptProof: ${(bytecode.length - 2) / 2} bytes of creation code`);
