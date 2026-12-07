import type { NextConfig } from "next";

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  serverExternalPackages: ["@stellar/stellar-sdk"],
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default config;
