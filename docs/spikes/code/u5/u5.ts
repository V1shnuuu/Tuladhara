// U5 spike: a passkey smart account (smart-account-kit / OpenZeppelin stellar-accounts)
// authorizes a contract call whose nested sub-call is USDC transfer(from = wallet).
// The passkey is a P-256 software authenticator that produces standard WebAuthn
// assertions, so the on-chain WebAuthn verifier checks real signatures.
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { writeFileSync } from "node:fs";
import {
  Address,
  Keypair,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { SmartAccountKit, MemoryStorage } from "smart-account-kit";

const RPC_URL = "https://soroban-testnet.stellar.org";
const PASSPHRASE = "Test SDF Network ; September 2015";
const ACCOUNT_WASM_HASH = "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";
const WEBAUTHN_VERIFIER = "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F";
const USDC_SAC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const PULLER = process.argv[2];
const RP_ID = "localhost";
const ORIGIN = "http://localhost";

const deployerSecret = process.env.DEPLOYER_SECRET;
if (!deployerSecret) throw new Error("DEPLOYER_SECRET is required");
if (!PULLER) throw new Error("usage: tsx u5.ts <puller-contract-id>");

const b64u = (b: Uint8Array | Buffer) => Buffer.from(b).toString("base64url");
const sha256 = (b: Uint8Array | Buffer) => createHash("sha256").update(b).digest();
const log: Record<string, unknown> = {};

// ---- software authenticator ----
let credKey: KeyObject | undefined;
let credId: Buffer | undefined;
let signCount = 0;

function clientData(type: string, challenge: string): Buffer {
  return Buffer.from(JSON.stringify({ type, challenge, origin: ORIGIN, crossOrigin: false }));
}

const webAuthn = {
  async startRegistration({ optionsJSON }: { optionsJSON: { challenge: string } }) {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    credKey = privateKey;
    credId = randomBytes(16);
    const jwk = publicKey.export({ format: "jwk" });
    const raw = Buffer.concat([
      Buffer.from([0x04]),
      Buffer.from(jwk.x!, "base64url"),
      Buffer.from(jwk.y!, "base64url"),
    ]);
    return {
      id: b64u(credId),
      rawId: b64u(credId),
      type: "public-key" as const,
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64u(clientData("webauthn.create", optionsJSON.challenge)),
        attestationObject: "",
        publicKey: b64u(raw),
        publicKeyAlgorithm: -7,
        transports: ["internal"],
      },
    } as never;
  },
  async startAuthentication({ optionsJSON }: { optionsJSON: { challenge: string } }) {
    if (!credKey || !credId) throw new Error("no credential registered");
    signCount += 1;
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(signCount);
    const authData = Buffer.concat([sha256(Buffer.from(RP_ID)), Buffer.from([0x05]), counter]);
    const cd = clientData("webauthn.get", optionsJSON.challenge);
    const sig = sign("sha256", Buffer.concat([authData, sha256(cd)]), credKey);
    return {
      id: b64u(credId),
      rawId: b64u(credId),
      type: "public-key" as const,
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64u(cd),
        authenticatorData: b64u(authData),
        signature: b64u(sig),
      },
    } as never;
  },
};

// ---- helpers ----
const server = new rpc.Server(RPC_URL);
const operator = Keypair.fromSecret(deployerSecret);

async function submit(tx: ReturnType<TransactionBuilder["build"]>): Promise<string> {
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") throw new Error(`send failed: ${JSON.stringify(sent.errorResult)}`);
  const done = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (done.status !== "SUCCESS") throw new Error(`tx ${sent.hash} ended ${done.status}`);
  return sent.hash;
}

async function balance(holder: string): Promise<bigint> {
  const src = await server.getAccount(operator.publicKey());
  const tx = new TransactionBuilder(src, { fee: "1000000", networkPassphrase: PASSPHRASE })
    .addOperation(Operation.invokeContractFunction({ contract: USDC_SAC, function: "balance", args: [new Address(holder).toScVal()] }))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) throw new Error("balance simulation failed");
  return scValToNative(sim.result.retval) as bigint;
}

async function invokeAsOperator(contract: string, fn: string, args: xdr.ScVal[]): Promise<string> {
  const src = await server.getAccount(operator.publicKey());
  const tx = new TransactionBuilder(src, { fee: "1000000", networkPassphrase: PASSPHRASE })
    .addOperation(Operation.invokeContractFunction({ contract, function: fn, args }))
    .setTimeout(60)
    .build();
  const prepared = await server.prepareTransaction(tx);
  prepared.sign(operator);
  return submit(prepared);
}

// ---- spike ----
const kit = new SmartAccountKit({
  rpcUrl: RPC_URL,
  networkPassphrase: PASSPHRASE,
  accountWasmHash: ACCOUNT_WASM_HASH,
  webauthnVerifierAddress: WEBAUTHN_VERIFIER,
  deployerSecret,
  rpId: RP_ID,
  rpName: "Tuladhara spike",
  allowedOrigins: [ORIGIN],
  storage: new MemoryStorage(),
  indexerUrl: false,
  webAuthn: webAuthn as never,
});

const created = await kit.createWallet("Tuladhara spike", "u5", { autoSubmit: true, forceMethod: "rpc" });
const wallet = created.contractId;
log.wallet = wallet;
log.walletDeployTx = created.submitResult?.hash;
console.log("wallet deployed", wallet, created.submitResult?.hash);

const rules = await kit.rules.list();
const ruleIds = rules.map((r) => Number((r as { id: number }).id));
log.contextRules = rules.map((r) => ({ id: (r as { id: number }).id, name: (r as { name: string }).name, type: JSON.stringify((r as { context_type: unknown }).context_type) }));
console.log("context rules", log.contextRules);

const amount = 10_000_000n; // 1 USDC
log.fundWalletTx = await invokeAsOperator(USDC_SAC, "transfer", [
  new Address(operator.publicKey()).toScVal(),
  new Address(wallet).toScVal(),
  nativeToScVal(5n * amount, { type: "i128" }),
]);
const walletBefore = await balance(wallet);
const opBefore = await balance(operator.publicKey());
log.walletBefore = walletBefore.toString();

// Build pull(from = wallet, token = USDC, to = operator, amount = 1 USDC)
const pullArgs = [
  new Address(wallet).toScVal(),
  new Address(USDC_SAC).toScVal(),
  new Address(operator.publicKey()).toScVal(),
  nativeToScVal(amount, { type: "i128" }),
];
const src = await server.getAccount(operator.publicKey());
const draft = new TransactionBuilder(src, { fee: "1000000", networkPassphrase: PASSPHRASE })
  .addOperation(Operation.invokeContractFunction({ contract: PULLER, function: "pull", args: pullArgs }))
  .setTimeout(120)
  .build();
const sim = await server.simulateTransaction(draft);
if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) throw new Error(`pull simulation failed: ${JSON.stringify(sim)}`);
const entries = sim.result.auth;
log.authEntries = entries.length;
type Inv = { function: { value?: { functionName?: unknown } }; subInvocations: Inv[] };
const fnName = (i: Inv) => String(Buffer.from((i.function.value?.functionName ?? "") as Uint8Array | string));
const root = (entries[0]!.toXdrObject() as unknown as { rootInvocation: Inv }).rootInvocation;
log.authTree = { root: fnName(root), subInvocations: root.subInvocations.map(fnName) };
console.log("auth tree", log.authTree);

// The account checks one context per invocation in the tree (root + nested),
// and requires one context rule id per context (error 3014 otherwise).
const countContexts = (i: Inv): number => 1 + i.subInvocations.reduce((n, s) => n + countContexts(s), 0);
const contexts = countContexts(root);
log.authContexts = contexts;
const signed = await Promise.all(
  entries.map(async (e) =>
    xdr.SorobanAuthorizationEntry.fromXdr(
      await kit.signAuthEntry(e.toXdr("base64"), { contextRuleIds: Array(contexts).fill(ruleIds[0]!) }),
      "base64",
    ),
  ),
);

const src2 = await server.getAccount(operator.publicKey());
const withAuth = new TransactionBuilder(src2, { fee: "1000000", networkPassphrase: PASSPHRASE })
  .addOperation(Operation.invokeContractFunction({ contract: PULLER, function: "pull", args: pullArgs, auth: signed }))
  .setTimeout(120)
  .build();
const signedSim = await server.simulateTransaction(withAuth);
if (!rpc.Api.isSimulationSuccess(signedSim)) {
  const events = (signedSim.events ?? []).map((ev) => {
    const o = ev.toXdrObject() as unknown;
    return JSON.stringify(o, (_k, v) => (typeof v === "bigint" ? v.toString() : v instanceof Uint8Array ? Buffer.from(v).toString("hex") : v));
  });
  writeFileSync(new URL("../../raw/U5-failed-sim-events.json", import.meta.url), JSON.stringify({ error: signedSim.error, events }, null, 2));
  throw new Error(`signed simulation failed: ${signedSim.error}`);
}
const prepared = await server.prepareTransaction(withAuth);
prepared.sign(operator);
log.pullTx = await submit(prepared);
console.log("pull tx", log.pullTx);

const walletAfter = await balance(wallet);
const opAfter = await balance(operator.publicKey());
log.walletAfter = walletAfter.toString();
log.walletDelta = (walletAfter - walletBefore).toString();
log.operatorDelta = (opAfter - opBefore).toString();
log.pass = walletBefore - walletAfter === amount && opAfter - opBefore === amount;
console.log(JSON.stringify(log, null, 2));
writeFileSync(new URL("../../raw/U5-run.json", import.meta.url), JSON.stringify(log, null, 2));
if (!log.pass) throw new Error("U5 balances did not move as expected");
