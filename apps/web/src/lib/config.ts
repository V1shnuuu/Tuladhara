import deployment from "../../../../deployments/testnet.json";

export const APP_NAME = "Tuladhara";

export const NETWORK = {
  name: "Stellar testnet",
  rpcUrl: "https://soroban-testnet.stellar.org",
  explorer: "https://stellar.expert/explorer/testnet",
} as const;

export const REFLECTOR_FIAT_TESTNET = deployment.external.reflectorFiat;

/** Contract addresses written by scripts/deploy.ts. */
export const CONTRACTS = deployment.contracts;

export const CORRIDOR = {
  code: "THB",
  country: "Thailand",
  currencyName: "Thai baht",
  symbol: "฿",
  minorDecimals: 2,
} as const;

/** Mirrors the contract configuration the deploy script will use. */
export const LIMITS = {
  maxUsdc: 200,
  maxOracleAgeSecs: 600,
  quoteTtlSecs: 60,
  payWindowSecs: 3600,
} as const;
