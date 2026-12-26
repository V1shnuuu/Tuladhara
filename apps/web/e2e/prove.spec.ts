// "Prove it on Ethereum", with this app's routes, Stellar, Sepolia and Axelarscan all stubbed in the
// page. Every other request that leaves this machine is refused, so nothing real is contacted or sent.
import { expect, test, type Page } from "@playwright/test";
import {
  Address,
  Keypair,
  nativeToScVal,
  SorobanDataBuilder,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { receiptProofAbi } from "@tuladhara/receipt-proof";
import { proofRecord, type ProofRecord, type ReceiptView } from "@tuladhara/sdk";
import { encodeErrorResult, encodeFunctionResult } from "viem";
import deployment from "../../../deployments/testnet.json" with { type: "json" };
import { runIn, scan, shots, toAmount, waitForQuote, watchConsole } from "./helpers";

test.use({ reducedMotion: "reduce" });

const FAMILY = Keypair.random().publicKey();
const ORDER = "preview-11-1797821454153";
const SEND_HASH = "ab".repeat(32);
const EXECUTE_HASH = `0x${"cd".repeat(32)}`;
const receipt: ReceiptView = {
  id: 11n,
  local: "THB",
  usdc_amount: 1_000_000_000n,
  oracle_local_open: 342_003n,
  quoted_local_minor: 339_950n,
  paid_local_minor: 339_950n,
  delivered_local_minor: 339_950n,
  spread_open_bps: 61n,
  spread_paid_bps: 61n,
  basis: "Recipient",
  finalized_at: 1_797_821_471n,
};

// ---- what Stellar answers ----------------------------------------------------

const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
const u64 = (v: bigint) => nativeToScVal(v, { type: "u64" });
const text = (v: string) => xdr.ScVal.scvString(v);
const tag = (v: string) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(v)]);
const account = (v: string) => new Address(v).toScVal();

const struct = (fields: Record<string, xdr.ScVal>) =>
  xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: fields[k]! })),
  );

const STORED = struct({
  id: u64(receipt.id),
  local: xdr.ScVal.scvSymbol(receipt.local),
  usdc_amount: i128(receipt.usdc_amount),
  oracle_local_open: i128(receipt.oracle_local_open),
  quoted_local_minor: i128(receipt.quoted_local_minor),
  paid_local_minor: i128(receipt.paid_local_minor),
  delivered_local_minor: i128(receipt.delivered_local_minor),
  spread_open_bps: i128(receipt.spread_open_bps),
  spread_paid_bps: i128(receipt.spread_paid_bps),
  basis: tag(receipt.basis),
  finalized_at: u64(receipt.finalized_at),
});

const PAYMENT = struct({
  id: u64(receipt.id),
  sender: account(FAMILY),
  recipient: account(FAMILY),
  local: xdr.ScVal.scvSymbol(receipt.local),
  usdc_amount: i128(receipt.usdc_amount),
  quoted_local_minor: i128(receipt.quoted_local_minor),
  max_spread_bps: i128(100n),
  guaranteed_min_local_minor: i128(336_000n),
  gaian_quote_id: text("q"),
  oracle_local_open: i128(receipt.oracle_local_open),
  spread_open_bps: i128(receipt.spread_open_bps),
  state: tag("Finalized"),
  escrow: xdr.ScVal.scvVoid(),
  opened_at: u64(1n),
  pay_deadline: u64(2n),
  challenge_deadline: u64(3n),
  gaian_order_id: text(ORDER),
  paid_local_minor: i128(receipt.paid_local_minor),
  spread_paid_bps: i128(receipt.spread_paid_bps),
  delivered_local_minor: i128(receipt.delivered_local_minor),
  closed_at: u64(receipt.finalized_at),
});

function simulated(transaction: string) {
  const tx = TransactionBuilder.fromXDR(transaction, "Test SDF Network ; September 2015");
  const op = "operations" in tx ? tx.operations[0]! : null;
  if (op?.type !== "invokeHostFunction" || op.func.type !== "hostFunctionTypeInvokeContract")
    throw new Error("unexpected simulation");
  const contract = Address.fromScAddress(op.func.invokeContract.contractAddress).toString();
  const value = contract === deployment.contracts.receipts ? STORED : PAYMENT;
  return {
    latestLedger: 1,
    minResourceFee: "100",
    transactionData: new SorobanDataBuilder().build().toXDR("base64"),
    results: [{ auth: [], xdr: value.toXDR("base64") }],
    events: [],
  };
}

// ---- the stubbed world --------------------------------------------------------

/** What the stubs do, and what the page asked of them. */
function world(over: { held?: Partial<ProofRecord> | null; enabled?: boolean } = {}) {
  return {
    enabled: over.enabled ?? true,
    /** What Sepolia holds: null for nothing. */
    held: over.held === undefined ? null : over.held,
    axelar: "approved",
    refusal: null as string | null,
    posts: [] as unknown[],
    escaped: [] as string[],
  };
}
type World = ReturnType<typeof world>;

function ethCall(w: World) {
  if (!w.held)
    return {
      error: {
        code: 3,
        message: "execution reverted",
        data: encodeErrorResult({
          abi: receiptProofAbi,
          errorName: "UnknownReceipt",
          args: [receipt.id],
        }),
      },
    };
  const record = { ...proofRecord(receipt, ORDER), ...w.held };
  return {
    result: encodeFunctionResult({
      abi: receiptProofAbi,
      functionName: "getReceipt",
      result: [record, true, 0],
    }),
  };
}

const delivery = (status: string) => ({
  status,
  call: { transactionHash: SEND_HASH },
  ...(status === "executed"
    ? {
        call: {
          transactionHash: SEND_HASH,
          returnValues: {
            payload: `0x${"0".repeat(64)}${receipt.id.toString(16).padStart(64, "0")}`,
          },
        },
        executed: { transactionHash: EXECUTE_HASH },
      }
    : {}),
});

const wire = {
  id: "11",
  usdcStroops: receipt.usdc_amount.toString(),
  marketMinor: receipt.oracle_local_open.toString(),
  quotedMinor: receipt.quoted_local_minor.toString(),
  guaranteedMinor: "336000",
  maxSpreadBps: 100,
  paidMinor: receipt.paid_local_minor.toString(),
  deliveredMinor: receipt.delivered_local_minor.toString(),
  spreadOpenBps: 61,
  basis: receipt.basis,
  finalizedAt: Number(receipt.finalized_at),
  recipient: FAMILY,
  orderId: ORDER,
};

async function stub(page: Page, w: World, theme = "light") {
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, json: body, headers: cors });
    if (url.hostname === "127.0.0.1") {
      switch (url.pathname) {
        case "/api/chain/status":
          return json({ enabled: w.enabled, paused: null });
        case "/api/chain/receipts":
          return json([wire]);
        case "/api/chain/events":
          return json([]);
        case "/api/market":
          return json({
            price: "2942033367231",
            decimals: 14,
            timestamp: Math.floor(Date.now() / 1000),
            readAt: Date.now(),
            source: "stub",
          });
        case "/api/chain/prove":
          w.posts.push(request.postDataJSON());
          return w.refusal
            ? json({ error: w.refusal }, 503)
            : json({ status: "sent", hash: SEND_HASH, confirmed: true });
      }
      return url.pathname.startsWith("/api/") ? route.abort() : route.continue();
    }
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    switch (url.hostname) {
      case "ethereum-sepolia-rpc.publicnode.com": {
        const call = request.postDataJSON() as { id: number; method: string };
        if (call.method !== "eth_call") {
          w.escaped.push(`sepolia ${call.method}`);
          return route.abort();
        }
        return json({ jsonrpc: "2.0", id: call.id, ...ethCall(w) });
      }
      case "soroban-testnet.stellar.org": {
        const call = request.postDataJSON() as {
          id: number;
          method: string;
          params: { transaction: string };
        };
        if (call.method !== "simulateTransaction") {
          w.escaped.push(`soroban ${call.method}`);
          return route.abort();
        }
        return json({ jsonrpc: "2.0", id: call.id, result: simulated(call.params.transaction) });
      }
      case "testnet.api.axelarscan.io": {
        const by = request.postDataJSON() as { txHash?: string };
        const status = by.txHash ? w.axelar : "executed";
        return json({ data: by.txHash || w.held ? [delivery(status)] : [] });
      }
      default:
        w.escaped.push(url.hostname);
        return route.abort();
    }
  });
  await page.addInitScript((t) => localStorage.setItem("theme", t), theme);
}

async function openReceipt(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Spread Board" }).first().click();
  await page.getByRole("button", { name: "#11" }).click();
  await expect(page.getByText("Receipt #11")).toBeVisible();
}

const panel = (page: Page) => page.getByRole("region", { name: "On Ethereum" });
const status = (page: Page) => panel(page).getByRole("status");
const button = (page: Page) => panel(page).getByRole("button");
const SAME = "Ethereum holds the same receipt.";

test("proving a receipt: one request, then what Sepolia holds", async ({ page }) => {
  const w = world();
  const errors = watchConsole(page);
  await stub(page, w);
  await openReceipt(page);
  await expect(status(page)).toHaveText("Ethereum does not hold this receipt yet.");
  // The app moves focus to the new screen's heading after a short delay. Let it happen first.
  await expect(page.locator('[data-scene="receipt"] h1')).toBeFocused();
  await button(page).focus();
  await page.keyboard.press("Enter");
  await expect(status(page)).toContainText("Approved on Ethereum");
  await expect(status(page)).toContainText("under a minute or two");
  // Focus stays where the person put it, and a second press sends nothing.
  await expect(button(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(panel(page).getByRole("link", { name: "Stellar send" })).toHaveAttribute(
    "href",
    `https://stellar.expert/explorer/testnet/tx/${SEND_HASH}`,
  );
  // Ethereum holds it before Axelarscan lists the transaction that stored it.
  w.held = {};
  await expect(status(page)).toHaveText(SAME, { timeout: 15_000 });
  w.axelar = "executed";
  await expect(panel(page).getByRole("link", { name: "Sepolia transaction" })).toHaveAttribute(
    "href",
    `https://sepolia.etherscan.io/tx/${EXECUTE_HASH}`,
    { timeout: 15_000 },
  );
  await expect(panel(page).getByRole("row", { name: /Arrived ฿3,399\.50 Yes/ })).toBeVisible();
  await expect(panel(page).getByRole("row", { name: new RegExp(ORDER) })).toBeVisible();
  await expect(panel(page)).toContainText("payout behind this receipt was simulated");
  await expect(panel(page).getByRole("link", { name: "Axelarscan" })).toHaveAttribute(
    "href",
    `https://testnet.axelarscan.io/gmp/${SEND_HASH}`,
  );
  await expect(button(page)).toHaveCount(0);
  expect(w.posts).toEqual([{ id: "11" }]);
  await page.screenshot({ path: `${shots}/prove-proven.png`, fullPage: true });
  await page.emulateMedia({ media: "print" });
  await expect(panel(page)).toBeHidden();
  expect(w.escaped).toEqual([]);
  expect(errors).toEqual([]);
});

test("an already proven receipt shows without a click, and with testnet off", async ({ page }) => {
  const w = world({ held: {}, enabled: false });
  await stub(page, w);
  await openReceipt(page);
  await expect(status(page)).toHaveText(SAME);
  await expect(panel(page).getByRole("link", { name: "Sepolia transaction" })).toHaveAttribute(
    "href",
    `https://sepolia.etherscan.io/tx/${EXECUTE_HASH}`,
  );
  await expect(button(page)).toHaveCount(0);
  expect(w.posts).toEqual([]);
  expect(w.escaped).toEqual([]);
});

test("with testnet off, an unproven receipt offers nothing", async ({ page }) => {
  const w = world({ enabled: false });
  await stub(page, w);
  await openReceipt(page);
  await page.waitForTimeout(2000);
  await expect(panel(page)).toHaveCount(0);
});

test("a different receipt on Ethereum is never a success", async ({ page }) => {
  const w = world({ held: { paidLocalMinor: 339_951n } });
  await stub(page, w);
  await openReceipt(page);
  await expect(status(page)).toHaveText(
    "Ethereum holds a different receipt. Do not treat it as proof.",
  );
  await expect(panel(page).getByText("No. Stellar has ฿3,399.50")).toBeVisible();
  await expect(panel(page).getByText(SAME)).toHaveCount(0);
});

test("a failed delivery says so and offers another try", async ({ page }) => {
  const w = world();
  w.axelar = "error";
  await stub(page, w);
  await openReceipt(page);
  await button(page).click();
  await expect(status(page)).toContainText("Axelar could not deliver the message.");
  await expect(status(page)).toContainText("No money of yours was involved");
  await expect(button(page)).toHaveText("Try again");
  w.refusal = "This hour's allowance for proofs is used up. Try again later.";
  await button(page).click();
  await expect(status(page)).toContainText("allowance for proofs is used up");
  expect(w.posts).toHaveLength(2);
});

test("a preview receipt has nothing to prove", async ({ page }) => {
  const w = world();
  await stub(page, w);
  await toAmount(page);
  await waitForQuote(page);
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await runIn(page, "Instant preview");
  await page.getByRole("button", { name: "Approve this payment" }).click();
  await page.getByRole("button", { name: "Yes, it arrived" }).click({ timeout: 20_000 });
  await page.getByRole("button", { name: "View receipt" }).click({ timeout: 10_000 });
  await expect(page.getByText(/Preview receipt/)).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
});

for (const theme of ["light", "dark"]) {
  test(`proving meets WCAG 2.1 AA (${theme})`, async ({ page }) => {
    const w = world();
    w.axelar = "error";
    await stub(page, w, theme);
    await openReceipt(page);
    await expect(button(page)).toHaveText("Prove it on Ethereum");
    await scan(page, "receipt (not proven)");
    await button(page).click();
    await expect(button(page)).toHaveText("Try again");
    await scan(page, "receipt (proof failed)");
    w.axelar = "approved";
    await button(page).click();
    await expect(status(page)).toContainText("Approved on Ethereum");
    await scan(page, "receipt (proving)");
    w.held = {};
    await expect(status(page)).toHaveText(SAME, { timeout: 15_000 });
    await scan(page, "receipt (proven)");
    await page.screenshot({ path: `${shots}/prove-${theme}.png`, fullPage: true });
    w.held = { paidLocalMinor: 1n };
    await openReceipt(page);
    await expect(status(page)).toContainText("different receipt");
    await scan(page, "receipt (mismatch)");
  });
}
