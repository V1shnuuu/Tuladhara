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
  // No other site may frame the app. Not a full CSP, and no Permissions-Policy: the camera and
  // passkeys are used.
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      ],
    },
  ],
};

export default config;
