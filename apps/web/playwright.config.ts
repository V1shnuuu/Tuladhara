import { defineConfig } from "@playwright/test";

// Locally: Edge against the dev server. In CI: bundled Chromium against the production build.
const ci = !!process.env.CI;

export default defineConfig({
  testDir: "e2e",
  timeout: 90_000,
  fullyParallel: false,
  reporter: ci ? [["list"], ["html", { open: "never" }]] : "list",
  retries: ci ? 1 : 0,
  use: {
    baseURL: "http://127.0.0.1:3000",
    ...(ci ? {} : { channel: "msedge" }),
    viewport: { width: 1440, height: 900 },
  },
  webServer: {
    command: ci
      ? "pnpm exec next start --port 3000 --hostname 127.0.0.1"
      : "pnpm exec next dev --port 3000 --hostname 127.0.0.1",
    url: "http://127.0.0.1:3000",
    reuseExistingServer: !ci,
    timeout: 120_000,
  },
});
