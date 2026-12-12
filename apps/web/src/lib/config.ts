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

/**
 * The demo offer is the live market amount less this fixed spread. It is an estimate: no payout
 * partner has quoted it, and nobody collects the spread in this build (ADR-010).
 */
export const DEMO_SPREAD_BPS = 60n;

export const CORRIDOR = {
  code: "THB",
  country: "Thailand",
  currencyName: "Thai baht",
  symbol: "฿",
  minorDecimals: 2,
} as const;

/** The deployed contract configuration (deployments/testnet.json), plus UI timings. */
export const LIMITS = {
  maxUsdc: Number(BigInt(deployment.params.maxUsdcAmount) / 10_000_000n),
  maxOracleAgeSecs: deployment.params.maxOracleAgeSecs,
  quoteTtlSecs: 60,
  payWindowSecs: deployment.params.payWindowSecs,
  challengeWindowSecs: deployment.params.challengeWindowSecs,
} as const;
