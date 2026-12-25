// The Sepolia side of the receipt proof scripts. SEPOLIA_PRIVATE_KEY (testnet only) and an
// optional SEPOLIA_RPC_URL come from the environment or apps/web/.env.local.
import { readFileSync } from "node:fs";
import { createPublicClient, http, type HttpTransport, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";

export function setting(name: string): string {
  const fromEnv = process.env[name];
  if (fromEnv) return fromEnv;
  let file: string;
  try {
    file = readFileSync(new URL("../apps/web/.env.local", import.meta.url), "utf8");
  } catch {
    return "";
  }
  const line = file.split(/\r?\n/).find((l) => l.trim().startsWith(`${name}=`));
  return (
    line
      ?.trim()
      .slice(name.length + 1)
      .replace(/^["']|["']$/g, "") ?? ""
  );
}

// No message here may contain the key.
export function sepoliaAccount() {
  const key = setting("SEPOLIA_PRIVATE_KEY");
  if (!key) throw new Error("Set SEPOLIA_PRIVATE_KEY (a Sepolia test key) in apps/web/.env.local.");
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(key))
    throw new Error("SEPOLIA_PRIVATE_KEY must be 64 hex characters.");
  try {
    return privateKeyToAccount(`0x${key.replace(/^0x/, "")}`);
  } catch {
    throw new Error("SEPOLIA_PRIVATE_KEY is not a valid private key.");
  }
}

export const sepoliaTransport = () => http(setting("SEPOLIA_RPC_URL") || undefined);
export const sepoliaClient: PublicClient<HttpTransport, typeof sepolia> = createPublicClient({
  chain: sepolia,
  transport: sepoliaTransport(),
});

export const etherscan = (hash: string) => `https://sepolia.etherscan.io/tx/${hash}`;

/** viem's full message can carry the RPC URL, which may hold an API key. */
export function shortError(e: unknown): string {
  const short = (e as { shortMessage?: string }).shortMessage;
  return short ?? (e instanceof Error ? e.message : String(e));
}
