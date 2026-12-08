import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

// The app imports deployments/testnet.json and workspace packages from the
// monorepo root, so tracing and Turbopack both start there.
const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  devIndicators: false,
  serverExternalPackages: ["@stellar/stellar-sdk"],
  outputFileTracingRoot: root,
  turbopack: { root },
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default config;
