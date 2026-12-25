// "Bring USDC from Ethereum", with the Ethereum wallet, Sepolia, Stellar, Circle
// and this app's operator routes all stubbed in the page. Every other request
// that leaves this machine is refused, so nothing real is contacted or sent.
import { expect, test, type Page } from "@playwright/test";
import { Keypair } from "@stellar/stellar-sdk";
import { scan, shots, watchConsole } from "./helpers";

test.use({ reducedMotion: "reduce" });

const sender = Keypair.random();
const G = sender.publicKey();
const FROM = `0x${"a1".repeat(20)}`;
const MESSENGER = "0x8fe6b999dc680ccfdd5bf7eb0974218be2542daa";
const SEPOLIA_USDC = "0x1c7d4b196cb0c7b01d743fbc6116a902379c7238";
const RECORD = "tuladhara.testnet.cctp-burn";
const MINT = "c".repeat(64);
const word = (n: bigint | number) => n.toString(16).padStart(64, "0");
const hex = (text: string) => Buffer.from(text).toString("hex");

// depositForBurnWithHook for 25 USDC to G, written out word by word.
const FORWARDER = "3de86ac50b47eaf2840fe23e48179551660fd1072fba6f445d4a6bd7af4ab93e";
const BURN_DATA = [
  "0x779b432d",
  word(25_000_000),
  word(27),
  FORWARDER, // mintRecipient
  SEPOLIA_USDC.slice(2).padStart(64, "0"),
  FORWARDER, // destinationCaller
  word(3000), // maxFee: 1 bps of 25 USDC, plus 20%
  word(1000),
  word(256),
  word(88),
  "00".repeat(28),
  "00000038",
  Buffer.from(G).toString("hex"),
  "00".repeat(8),
].join("");

interface Sent {
  to: string;
  data: string;
  hash: string;
}

/** What the stubs do, and what the page asked of them. */
function world() {
  return {
    chain: "0xaa36a7",
    switches: true,
    rejects: false,
    delivered: false,
    allowance: 0n,
    block: 100,
    sent: [] as Sent[],
    routeBodies: [] as unknown[],
    escaped: [] as string[],
  };
}
type World = ReturnType<typeof world>;

function sepolia(w: World, method: string, params: unknown[] = []): unknown {
  const first = params[0] as { data?: string; to?: string; chainId?: string } | string;
  const found = w.sent.find((s) => s.hash === first);
  switch (method) {
    case "eth_chainId":
      return w.chain;
    case "eth_requestAccounts":
    case "eth_accounts":
      return [FROM];
    case "wallet_switchEthereumChain":
      if (!w.switches) return { error: { code: 4902, message: "unknown chain" } };
      w.chain = "0xaa36a7";
      return null;
    case "eth_getBalance":
      return "0xde0b6b3a7640000";
    case "eth_blockNumber":
      return `0x${(w.block++).toString(16)}`;
    case "eth_call": {
      const data = (first as { data: string }).data;
      if (data.startsWith("0x70a08231")) return `0x${word(1_000_000_000)}`;
      if (data.startsWith("0xdd62ed3e")) return `0x${word(w.allowance)}`;
      return data.startsWith("0x095ea7b3") ? `0x${word(1)}` : "0x";
    }
    case "eth_sendTransaction": {
      const tx = first as { data: string; to: string };
      if (w.rejects) return { error: { code: 4001, message: "User rejected the request." } };
      if (tx.data.startsWith("0x095ea7b3")) w.allowance = BigInt(`0x${tx.data.slice(74)}`);
      const hash = `0x${word(w.sent.length + 1)}`;
      w.sent.push({ to: tx.to.toLowerCase(), data: tx.data, hash });
      return hash;
    }
    case "eth_getTransactionByHash":
      return found
        ? {
            hash: found.hash,
            from: FROM,
            to: found.to,
            input: found.data,
            nonce: "0x4",
            value: "0x0",
            gas: "0x30d40",
            gasPrice: "0x1",
            type: "0x0",
            chainId: "0xaa36a7",
            blockHash: `0x${word(1)}`,
            blockNumber: "0x1",
            transactionIndex: "0x0",
            v: "0x1b",
            r: "0x1",
            s: "0x1",
          }
        : null;
    case "eth_getTransactionReceipt":
      return found
        ? {
            transactionHash: found.hash,
            from: FROM,
            to: found.to,
            status: "0x1",
            type: "0x0",
            blockHash: `0x${word(1)}`,
            blockNumber: "0x1",
            transactionIndex: "0x0",
            contractAddress: null,
            cumulativeGasUsed: "0x1",
            gasUsed: "0x1",
            effectiveGasPrice: "0x1",
            logs: [],
            logsBloom: `0x${"0".repeat(512)}`,
          }
        : null;
    default:
      return { error: { code: -32601, message: `not stubbed: ${method}` } };
  }
}

async function stub(page: Page, w: World, theme = "light") {
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const json = (body: unknown) => route.fulfill({ json: body, headers: cors });
    if (url.hostname === "127.0.0.1") {
      if (url.pathname === "/api/chain/status") return json({ enabled: true, paused: null });
      if (url.pathname === "/api/chain/cctp") {
        w.routeBodies.push(request.postDataJSON());
        return json(
          w.delivered
            ? { status: "done", recipient: G, arrived: "24997000", mintHash: MINT }
            : { status: "pending" },
        );
      }
      if (/^\/api\/chain\/(operator|sponsor|passkey)$/.test(url.pathname)) return route.abort();
      return route.continue();
    }
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    switch (url.hostname) {
      case "ethereum-sepolia-rpc.publicnode.com": {
        const call = request.postDataJSON() as { id: number; method: string; params: unknown[] };
        return json({ jsonrpc: "2.0", id: call.id, result: sepolia(w, call.method, call.params) });
      }
      case "iris-api-sandbox.circle.com":
        return json([{ finalityThreshold: 1000, minimumFee: 1 }]);
      case "horizon-testnet.stellar.org":
        return json({
          _links: {},
          id: G,
          account_id: G,
          sequence: "1",
          subentry_count: 1,
          balances: [
            { asset_type: "native", balance: "1000.0000000" },
            {
              asset_type: "credit_alphanum4",
              asset_code: "USDC",
              asset_issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
              balance: "500.0000000",
            },
          ],
        });
      case "soroban-testnet.stellar.org": {
        const call = request.postDataJSON() as { id: number; method: string };
        if (call.method === "getLedgerEntries")
          return json({ jsonrpc: "2.0", id: call.id, result: { entries: [], latestLedger: 1 } });
        w.escaped.push(`soroban ${call.method}`);
        return route.abort();
      }
      case "friendbot.stellar.org":
        return json({});
      default:
        w.escaped.push(url.hostname);
        return route.abort();
    }
  });
  await page.exposeFunction("stubEthereum", (method: string, params: unknown[]) =>
    sepolia(w, method, params),
  );
  await page.addInitScript(
    ({ secret, theme }) => {
      if (!localStorage.getItem("tuladhara.testnet.sender"))
        localStorage.setItem("tuladhara.testnet.sender", secret);
      localStorage.setItem("theme", theme);
      const ask = (
        window as unknown as { stubEthereum: (m: string, p: unknown) => Promise<unknown> }
      ).stubEthereum;
      const provider = {
        request: async ({ method, params }: { method: string; params?: unknown }) => {
          const result = (await ask(method, params)) as { error?: { code: number } } | null;
          if (result && typeof result === "object" && result.error) throw result.error;
          return result;
        },
      };
      window.addEventListener("eip6963:requestProvider", () =>
        window.dispatchEvent(
          new CustomEvent("eip6963:announceProvider", {
            detail: { info: { uuid: "stub", name: "Stub Wallet" }, provider },
          }),
        ),
      );
    },
    { secret: sender.secret(), theme },
  );
}

const heading = (page: Page) => page.getByRole("heading", { name: "Bring USDC from Ethereum" });
const transfer = (page: Page) => page.getByRole("button", { name: "Transfer with Stub Wallet" });
const saved = (page: Page) => page.evaluate((k) => localStorage.getItem(k), RECORD);
const burns = (w: World) => w.sent.filter((s) => s.to === MESSENGER);

async function toBridge(page: Page, amount = "25") {
  await page.goto("/");
  await page.getByRole("button", { name: "Send money" }).click();
  await page.getByRole("button", { name: "Use a sample PromptPay code" }).click();
  await page.getByRole("button", { name: "Bring USDC from Ethereum" }).click();
  await expect(heading(page)).toBeFocused();
  await page.getByRole("textbox", { name: /^Amount from Sepolia/ }).fill(amount);
}

test("USDC comes over from Ethereum and fills Amount", async ({ page }) => {
  const w = world();
  w.delivered = true;
  const errors = watchConsole(page);
  await stub(page, w);
  await toBridge(page);
  await expect(page.getByText("At least 24.997 USDC arrives.")).toBeVisible();
  await expect(page.getByText(`${G.slice(0, 4)}…${G.slice(-4)}`)).toBeVisible();
  await transfer(page).dblclick();
  await expect(page.getByText("24.997 USDC arrived in your Stellar wallet.")).toBeVisible({
    timeout: 30_000,
  });
  expect(w.sent.map((s) => [s.to, s.data])).toEqual([
    [SEPOLIA_USDC, `0x095ea7b3${MESSENGER.slice(2).padStart(64, "0")}${word(25_000_000)}`],
    [MESSENGER, BURN_DATA],
  ]);
  expect(w.routeBodies[0]).toEqual({ burnHash: burns(w)[0]!.hash });
  expect(await saved(page)).toBeNull();
  await expect(page.getByRole("link", { name: "Sepolia transaction" })).toHaveAttribute(
    "href",
    `https://sepolia.etherscan.io/tx/${burns(w)[0]!.hash}`,
  );
  await expect(page.getByRole("link", { name: "Stellar transaction" })).toHaveAttribute(
    "href",
    `https://stellar.expert/explorer/testnet/tx/${MINT}`,
  );
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("textbox", { name: /^You send/ })).toHaveValue("24.99");
  expect(w.escaped).toEqual([]);
  expect(errors).toEqual([]);
});

test("cancelling in the wallet saves nothing", async ({ page }) => {
  const w = world();
  w.rejects = true;
  w.allowance = 10n ** 12n;
  await stub(page, w);
  await toBridge(page);
  await transfer(page).click();
  await expect(page.getByText("You cancelled in your wallet. No USDC moved.")).toBeVisible();
  expect(w.sent).toEqual([]);
  expect(await saved(page)).toBeNull();
  expect(w.routeBodies).toEqual([]);
  await expect(transfer(page)).toBeEnabled();
});

test("a wallet on another network is refused", async ({ page }) => {
  const w = world();
  w.chain = "0x1";
  w.switches = false;
  await stub(page, w);
  await toBridge(page);
  await transfer(page).click();
  await expect(page.getByText(/Switch it to Sepolia/)).toBeVisible();
  expect(w.sent).toEqual([]);
  expect(await saved(page)).toBeNull();
});

test("after a reload the burn is resumed, not repeated", async ({ page }) => {
  test.setTimeout(120_000);
  const w = world();
  await stub(page, w);
  await toBridge(page);
  await transfer(page).click();
  await expect(page.getByText(/Transfer sent\. Waiting/)).toBeVisible({ timeout: 30_000 });
  expect(await saved(page)).toContain(burns(w)[0]!.hash);
  await page.reload();
  // A reload stays on the scene; arriving at the start page offers it too.
  await expect(heading(page)).toBeVisible();
  await expect(page.getByText(/Transfer sent\. Waiting/)).toBeVisible();
  await page.goto("/");
  await page.getByRole("button", { name: "Finish your transfer from Ethereum" }).click();
  await expect(heading(page)).toBeVisible();
  await expect(page.getByText(/Transfer sent\. Waiting/)).toBeVisible();
  await expect(transfer(page)).toHaveCount(0);
  w.delivered = true;
  await expect(page.getByText("24.997 USDC arrived in your Stellar wallet.")).toBeVisible({
    timeout: 30_000,
  });
  expect(burns(w)).toHaveLength(1);
  expect(await saved(page)).toBeNull();
  // The recipient was lost with the reload, so Continue asks for it again.
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Who are you sending to?" })).toBeVisible();
});

test("a pasted hash is followed only when it pays a wallet in this browser", async ({ page }) => {
  const w = world();
  w.delivered = true;
  await stub(page, w);
  const stranger = Keypair.random().publicKey();
  const theirs = { to: MESSENGER, hash: `0x${"d".repeat(64)}` };
  const mine = { to: MESSENGER, hash: `0x${"e".repeat(64)}` };
  w.sent.push(
    { ...theirs, data: BURN_DATA.replace(Buffer.from(G).toString("hex"), hex(stranger)) },
    { ...mine, data: BURN_DATA },
  );
  await toBridge(page);
  await page.getByText("Already sent a transfer?").click();
  const field = page.getByRole("textbox", { name: "Its Sepolia transaction hash" });
  const finish = page.getByRole("button", { name: "Finish with this hash" });
  await field.fill(theirs.hash);
  await finish.click();
  await expect(page.getByText(/pays a Stellar wallet that is not in this browser/)).toBeVisible();
  expect(await saved(page)).toBeNull();
  expect(w.routeBodies).toEqual([]);
  await field.fill(mine.hash);
  await finish.click();
  await expect(page.getByText("24.997 USDC arrived in your Stellar wallet.")).toBeVisible({
    timeout: 30_000,
  });
  expect(w.routeBodies[0]).toEqual({ burnHash: mine.hash });
});

for (const theme of ["light", "dark"]) {
  test(`bringing USDC meets WCAG 2.1 AA (${theme})`, async ({ page }) => {
    test.setTimeout(120_000);
    const w = world();
    await stub(page, w, theme);
    await toBridge(page, "1,000");
    await scan(page, "bridge (form, amount too large)");
    await page.getByRole("textbox", { name: /^Amount from Sepolia/ }).fill("25");
    await expect(page.getByText("At least 24.997 USDC arrives.")).toBeVisible();
    await page.screenshot({ path: `${shots}/bridge-form-${theme}.png`, fullPage: true });
    await transfer(page).click();
    await expect(page.getByText(/Transfer sent\. Waiting/)).toBeVisible({ timeout: 30_000 });
    await scan(page, "bridge (waiting)");
    await page.screenshot({ path: `${shots}/bridge-waiting-${theme}.png`, fullPage: true });
    w.delivered = true;
    await expect(page.getByText("24.997 USDC arrived in your Stellar wallet.")).toBeVisible({
      timeout: 30_000,
    });
    await scan(page, "bridge (arrived)");
    await page.screenshot({ path: `${shots}/bridge-arrived-${theme}.png`, fullPage: true });
  });
}
