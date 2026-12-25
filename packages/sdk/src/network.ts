import { Networks } from "@stellar/stellar-sdk";

export interface NetworkConfig {
  name: string;
  rpcUrl: string;
  horizonUrl: string;
  friendbotUrl: string | null;
  passphrase: string;
  explorer: string;
}

export const TESTNET: NetworkConfig = {
  name: "Stellar testnet",
  rpcUrl: "https://soroban-testnet.stellar.org",
  horizonUrl: "https://horizon-testnet.stellar.org",
  friendbotUrl: "https://friendbot.stellar.org",
  passphrase: Networks.TESTNET,
  explorer: "https://stellar.expert/explorer/testnet",
};

/** Shape of deployments/<network>.json, written by scripts/deploy.ts. */
export interface Deployment {
  network: string;
  contracts: { remittance: string; rateGuard: string; receipts: string; escrowAgent: string };
  /** Uploaded passkey wallet wasm: one wallet per passkey is deployed from it (ADR-007). */
  passkeyWalletWasmHash?: string;
  accounts: { admin: string; arbiter: string; operator: string; platform: string };
  external: { reflectorFiat: string; usdcSac: string; usdcIssuer: string };
  params: {
    maxOracleAgeSecs: number;
    maxUsdcAmount: string;
    payWindowSecs: number;
    challengeWindowSecs: number;
    corridor: { local: string; minorDecimals: number };
  };
  /** The Axelar receipt proof, added by scripts/deploy-receipt-proof.ts. */
  receiptProof?: { sender: string; proof: string };
}

export const USDC_DECIMALS = 7;
const STROOPS_PER_USDC = 10n ** BigInt(USDC_DECIMALS);

/** "12.5" or 12.5 USDC to 7-decimal stroops, exactly (no float rounding for strings). */
export function toStroops(usdc: string | number): bigint {
  const text = typeof usdc === "number" ? usdc.toFixed(USDC_DECIMALS) : usdc.trim();
  const m = /^(\d+)(?:\.(\d{0,7})\d*)?$/.exec(text);
  if (!m) throw new RangeError(`not a USDC amount: ${String(usdc)}`);
  return BigInt(m[1]!) * STROOPS_PER_USDC + BigInt((m[2] ?? "").padEnd(USDC_DECIMALS, "0"));
}

/** 7-decimal stroops to a decimal string with 7 places, e.g. 125000000n -> "12.5000000". */
export function fromStroops(stroops: bigint): string {
  const sign = stroops < 0n ? "-" : "";
  const abs = stroops < 0n ? -stroops : stroops;
  return `${sign}${abs / STROOPS_PER_USDC}.${(abs % STROOPS_PER_USDC).toString().padStart(USDC_DECIMALS, "0")}`;
}
