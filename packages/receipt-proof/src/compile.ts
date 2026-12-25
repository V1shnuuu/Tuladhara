// Compiles a Solidity file of this package with the pinned solc.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import solc from "solc";

/** Set here and in the tests' EVM, so both speak the same opcodes. */
export const EVM_VERSION = "prague";

export interface Compiled {
  abi: unknown[];
  bytecode: `0x${string}`;
}

interface SolcOutput {
  errors?: { severity: string; formattedMessage: string }[];
  contracts: Record<
    string,
    Record<string, { abi: unknown[]; evm: { bytecode: { object: string } } }>
  >;
}

const require = createRequire(import.meta.url);
const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

function findImport(path: string): { contents: string } | { error: string } {
  try {
    return { contents: readFileSync(require.resolve(path), "utf8") };
  } catch {
    return { error: `not found: ${path}` };
  }
}

/** `path` is relative to the package root; `name` is the contract inside it. */
export function compile(path: string, name: string): Compiled {
  const input = {
    language: "Solidity",
    sources: { [path]: { content: source(path) } },
    settings: {
      evmVersion: EVM_VERSION,
      optimizer: { enabled: true, runs: 200 },
      outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } },
    },
  };
  const output = JSON.parse(
    solc.compile(JSON.stringify(input), { import: findImport }),
  ) as SolcOutput;
  const problems = output.errors ?? [];
  if (problems.length > 0) throw new Error(problems.map((e) => e.formattedMessage).join("\n"));
  const contract = output.contracts[path]![name]!;
  return { abi: contract.abi, bytecode: `0x${contract.evm.bytecode.object}` };
}
