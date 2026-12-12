// Deploy the four Tuladhara contracts to Stellar testnet and wire them together.
//
//   pnpm --filter @tuladhara/scripts deploy
//
// Keys live in the Stellar CLI keystore (identities tuladhara-*), never in the
// repository. The result is written to deployments/testnet.json.

import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const NETWORK = "testnet";
const REFLECTOR_FIAT = "CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W";
const USDC_ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const USDC_SAC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const ESCROW_WASM = "contracts/vendor/trustless_work_escrow.wasm";
const RELEASE = "target/wasm32v1-none/release";

const PARAMS = {
  maxOracleAgeSecs: 600,
  maxUsdcAmount: 200n * 10_000_000n, // 200 USDC, 7 decimals
  payWindowSecs: 3_600,
  challengeWindowSecs: 86_400,
  corridor: { local: "THB", minorDecimals: 2 },
} as const;

const ID = {
  admin: "tuladhara-admin",
  arbiter: "tuladhara-arbiter",
  platform: "tuladhara-platform",
  operator: "tuladhara-operator",
} as const;

function stellar(args: string[], quiet = false): string {
  if (!quiet)
    console.log(
      `$ stellar ${args.map((a) => (a.length > 72 ? a.slice(0, 69) + "..." : a)).join(" ")}`,
    );
  return execFileSync("stellar", args, {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function lastLine(out: string): string {
  return out.split(/\r?\n/).filter(Boolean).at(-1) ?? "";
}

function address(identity: string): string {
  return stellar(["keys", "address", identity], true);
}

function ensureIdentity(identity: string): string {
  try {
    return address(identity);
  } catch {
    stellar(["keys", "generate", identity, "--network", NETWORK, "--fund"]);
    return address(identity);
  }
}

function ensureUsdcTrustline(identity: string): void {
  try {
    stellar([
      "tx",
      "new",
      "change-trust",
      "--source",
      identity,
      "--line",
      `USDC:${USDC_ISSUER}`,
      "--network",
      NETWORK,
    ]);
  } catch (e) {
    // An existing trustline makes the operation a no-op; anything else is fatal.
    const msg = String((e as { stderr?: string }).stderr ?? e);
    if (!/already|exist/i.test(msg)) throw e;
  }
}

function deploy(wasm: string, ctor: string[]): string {
  return lastLine(
    stellar([
      "contract",
      "deploy",
      "--wasm",
      wasm,
      "--source",
      ID.admin,
      "--network",
      NETWORK,
      "--",
      ...ctor,
    ]),
  );
}

function invoke(contract: string, source: string, fn: string, args: string[], send = true): string {
  return lastLine(
    stellar([
      "contract",
      "invoke",
      "--id",
      contract,
      "--source",
      source,
      "--network",
      NETWORK,
      ...(send ? [] : ["--send=no"]),
      "--",
      fn,
      ...args,
    ]),
  );
}

const admin = ensureIdentity(ID.admin);
const arbiter = ensureIdentity(ID.arbiter);
const platform = ensureIdentity(ID.platform);
const operator = address(ID.operator);
ensureUsdcTrustline(ID.platform);

stellar(["contract", "build"]);
const escrowWasmHash = lastLine(
  stellar([
    "contract",
    "upload",
    "--wasm",
    ESCROW_WASM,
    "--source",
    ID.admin,
    "--network",
    NETWORK,
  ]),
);
const passkeyWalletWasmHash = lastLine(
  stellar([
    "contract",
    "upload",
    "--wasm",
    `${RELEASE}/passkey_wallet.wasm`,
    "--source",
    ID.admin,
    "--network",
    NETWORK,
  ]),
);

const receipts = deploy(`${RELEASE}/receipts.wasm`, ["--admin", admin]);
const rateGuard = deploy(`${RELEASE}/rate_guard.wasm`, [
  "--admin",
  admin,
  "--reflector",
  REFLECTOR_FIAT,
  "--max_oracle_age_secs",
  String(PARAMS.maxOracleAgeSecs),
]);
const escrowAgent = deploy(`${RELEASE}/escrow_agent.wasm`, ["--admin", admin]);
const config = {
  arbiter,
  operator,
  rate_guard: rateGuard,
  receipts,
  escrow_agent: escrowAgent,
  usdc: USDC_SAC,
  escrow_wasm_hash: escrowWasmHash,
  trustless_work_fee_to: platform,
  max_usdc_amount: PARAMS.maxUsdcAmount.toString(),
  pay_window_secs: PARAMS.payWindowSecs,
  challenge_window_secs: PARAMS.challengeWindowSecs,
};
const remittance = deploy(`${RELEASE}/remittance.wasm`, ["--config", JSON.stringify(config)]);

invoke(receipts, ID.admin, "set_writer", ["--admin", admin, "--writer", remittance]);
invoke(escrowAgent, ID.admin, "bind", ["--admin", admin, "--remittance", remittance]);
invoke(rateGuard, ID.admin, "set_corridor", [
  "--admin",
  admin,
  "--local",
  PARAMS.corridor.local,
  "--minor_decimals",
  String(PARAMS.corridor.minorDecimals),
  "--enabled",
  "true",
]);

// Smoke check against the live oracle: 1 USDC at an offer of zero spread is evaluated, not refused.
const evaluation = invoke(
  rateGuard,
  ID.admin,
  "evaluate",
  ["--local", PARAMS.corridor.local, "--usdc_amount", "10000000", "--candidate_local_minor", "0"],
  false,
);

const out = {
  network: NETWORK,
  deployedAt: new Date().toISOString(),
  contracts: { remittance, rateGuard, receipts, escrowAgent },
  escrowWasmHash,
  passkeyWalletWasmHash,
  accounts: { admin, arbiter, operator, platform },
  external: { reflectorFiat: REFLECTOR_FIAT, usdcSac: USDC_SAC, usdcIssuer: USDC_ISSUER },
  params: { ...PARAMS, maxUsdcAmount: PARAMS.maxUsdcAmount.toString() },
  smokeCheck: {
    fn: "rate_guard.evaluate(THB, 1 USDC, 0)",
    result: JSON.parse(evaluation) as unknown,
  },
};
mkdirSync(resolve(ROOT, "deployments"), { recursive: true });
writeFileSync(resolve(ROOT, "deployments/testnet.json"), JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify(out.contracts, null, 2));
