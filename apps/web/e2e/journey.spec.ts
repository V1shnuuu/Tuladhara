import { expect, test } from "@playwright/test";
import { Keypair } from "@stellar/stellar-sdk";
import { approve, runIn, shots, toAmount, waitForQuote, watchConsole } from "./helpers";

test("send, family confirms, receipt", async ({ page }) => {
  const errors = watchConsole(page);
  await toAmount(page);
  await waitForQuote(page);
  await expect(page.getByText("Within your limit", { exact: true })).toBeVisible();
  await page.screenshot({ path: `${shots}/03-amount.png`, fullPage: true });
  await approve(page);
  await runIn(page, "Instant preview");
  await expect(page.getByText("Checks that will run when you approve")).toBeVisible();
  await page.screenshot({ path: `${shots}/04-review.png`, fullPage: true });
  await page.getByRole("button", { name: "Approve this payment" }).click();
  await expect(page.getByRole("heading", { name: "Your payment is on its way." })).toBeVisible({
    timeout: 10_000,
  });
  await expect(page.getByText("Did ฿")).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: `${shots}/05-track.png`, fullPage: true });
  await page.getByRole("button", { name: "Yes, it arrived" }).click();
  await page.getByRole("button", { name: "View receipt" }).click({ timeout: 10_000 });
  await expect(
    page.getByRole("heading", { name: "Here is the record of this payment." }),
  ).toBeVisible();
  await expect(page.getByRole("img", { name: "confirmed by family" })).toBeVisible();
  // The baht payout is simulated, so the receipt must not claim a measured spread.
  await expect(page.getByText("Quoted spread (payout simulated)", { exact: true })).toBeVisible();
  await expect(
    page.getByText(/The baht payout was simulated, so no money moved in Thailand/),
  ).toBeVisible();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${shots}/06-receipt.png`, fullPage: true });
  await page.getByRole("button", { name: "Spread Board" }).first().click();
  await expect(page.getByRole("heading", { name: "The Spread Board" })).toBeVisible();
  await expect(page.getByRole("table")).toBeVisible();
  // This session's receipt used a simulated payout: the Board must say so, and the table row must be tagged.
  await expect(
    page.getByText(
      /receipts? used a simulated payout\. They are listed below but not counted in the average/,
    ),
  ).toBeVisible();
  await expect(page.getByRole("cell", { name: /· simulated/ }).first()).toBeVisible();
  // The live feed needs Soroban RPC; wait for it for the screenshot, but don't fail without it.
  await page
    .getByRole("list", { name: "Latest contract events" })
    .waitFor({ timeout: 15_000 })
    .catch(() => undefined);
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${shots}/07-board.png`, fullPage: true });
  expect(errors).toEqual([]);
});

test("an offer beyond the limit is refused, raising the limit continues", async ({ page }) => {
  const errors = watchConsole(page);
  await toAmount(page);
  await page.getByRole("slider").fill("10");
  await waitForQuote(page);
  await expect(page.getByText("Refused", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "See your options" }).click();
  await expect(
    page.getByRole("heading", { name: "This offer is worse than your limit" }),
  ).toBeVisible();
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${shots}/08-refused.png`, fullPage: true });
  await page.getByRole("button", { name: /^Raise my limit to/ }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: /and review$/ }).click();
  await expect(page.getByRole("heading", { name: "SOMCHAI JAIDEE receives" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("a minimum above the offer is refused", async ({ page }) => {
  const errors = watchConsole(page);
  await toAmount(page);
  await page.getByPlaceholder("Optional").fill("999999");
  await waitForQuote(page);
  await page.getByRole("button", { name: "See your options" }).click();
  await expect(
    page.getByRole("heading", { name: "This offer is below your minimum" }),
  ).toBeVisible();
  await page.getByRole("button", { name: /^Lower my minimum to/ }).click();
  await expect(
    page.getByRole("heading", { name: "How much, and how far from market?" }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test("payout times out and the sender reclaims", async ({ page }) => {
  const errors = watchConsole(page);
  await toAmount(page);
  await approve(page);
  await runIn(page, "Instant preview");
  await page.getByRole("radio", { name: "Payout fails" }).click();
  await page.getByRole("button", { name: "Approve this payment" }).click();
  await page.getByRole("button", { name: /^Reclaim/ }).click({ timeout: 30_000 });
  await page.getByRole("button", { name: "View receipt" }).click({ timeout: 10_000 });
  await expect(page.getByRole("heading", { name: "Your money came back." })).toBeVisible();
  await expect(page.getByRole("img", { name: "refunded less fee" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("a shortfall goes to a reviewer", async ({ page }) => {
  const errors = watchConsole(page);
  await toAmount(page);
  await approve(page);
  await runIn(page, "Instant preview");
  await page.getByRole("button", { name: "Approve this payment" }).click();
  await page.getByRole("button", { name: "It was less" }).click({ timeout: 20_000 });
  await page.getByRole("button", { name: "Send to a reviewer" }).click();
  await expect(page.getByText("A reviewer is checking")).toBeVisible();
  await page.getByRole("button", { name: "View receipt" }).click({ timeout: 15_000 });
  await expect(page.getByRole("img", { name: "decided by reviewer" })).toBeVisible();
  await expect(page.getByText("Returned for the gap")).toBeVisible();
  expect(errors).toEqual([]);
});

test("a mistyped amount does not break the page, and a comma amount is read", async ({ page }) => {
  const errors = watchConsole(page);
  await toAmount(page);
  await approve(page);
  await runIn(page, "Instant preview");
  await page.getByRole("button", { name: "Approve this payment" }).click();
  await page.getByRole("button", { name: "It was less" }).click({ timeout: 20_000 });
  const amount = page.getByRole("textbox", { name: /^How much arrived\?/ });
  await amount.fill(".");
  await expect(page.getByText("Did ฿")).toBeVisible();
  await expect(amount).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByText("Enter an amount like 3,300.50.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirm this amount" })).toBeDisabled();
  await amount.fill("999,999");
  await expect(amount).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByText(/^That is more than the ฿[\d,.]+ that was paid\.$/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirm this amount" })).toBeDisabled();
  await amount.fill("1,234.50");
  await page.getByRole("button", { name: "Send to a reviewer" }).click();
  await expect(page.getByText(/฿1,234\.50 arrived/)).toBeVisible();
  expect(errors).toEqual([]);
});

test("a real transfer on Stellar testnet: open, escrow, fund, payout, confirm, receipt", async ({
  page,
  request,
}) => {
  const status = (await (await request.get("/api/chain/status")).json()) as {
    enabled: boolean;
    paused: string | null;
  };
  test.skip(!status.enabled, `testnet transfers are off here: ${status.paused ?? "unknown"}`);
  test.setTimeout(300_000);
  const errors = watchConsole(page);
  await toAmount(page);
  await approve(page);
  await runIn(page, "Stellar testnet");
  await expect(page.getByText(/Real contracts and test USDC/)).toBeVisible();
  await page.getByRole("button", { name: "Approve this payment" }).click();
  await expect(page.getByRole("heading", { name: "Your payment is on its way." })).toBeVisible({
    timeout: 10_000,
  });
  await expect(page.getByText("Running on Stellar testnet with test USDC.")).toBeVisible();
  // Wallet setup (first run), open, attach_escrow, fund, mark_paid: each waits for the network.
  await expect(page.getByText("Did ฿")).toBeVisible({ timeout: 180_000 });
  await expect(page.getByRole("link", { name: /view transaction on Stellar Expert/ })).toHaveCount(
    4,
  );
  await page.waitForTimeout(1500); // let the family's phone settle for the screenshot
  await page.screenshot({ path: `${shots}/10-testnet-track.png`, fullPage: true });
  await page.getByRole("button", { name: "Yes, it arrived" }).click();
  await page.getByRole("button", { name: "View receipt" }).click({ timeout: 90_000 });
  await expect(page.getByRole("img", { name: "confirmed by family" })).toBeVisible();
  await expect(page.getByText(/Recorded on Stellar testnet as receipt \d+/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Closing transaction" })).toHaveAttribute(
    "href",
    /stellar\.expert\/explorer\/testnet\/tx\//,
  );
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${shots}/11-testnet-receipt.png`, fullPage: true });
  await page.getByRole("button", { name: "Spread Board" }).first().click();
  await expect(page.getByRole("button", { name: /^#\d+$/ }).first()).toBeVisible({
    timeout: 20_000,
  });
  // The live feed reads the contract's events: this payment's release is among them.
  await expect(
    page
      .getByRole("list", { name: "Latest contract events" })
      .getByText("Escrow released, receipt written")
      .first(),
  ).toBeVisible({ timeout: 20_000 });
  expect(errors).toEqual([]);

  // The family's account was sponsored: it exists, holds no XLM, and its reserve is the operator's.
  const secret = await page.evaluate(() => localStorage.getItem("tuladhara.testnet.family"));
  const family = Keypair.fromSecret(secret ?? "").publicKey();
  const account = (await (
    await request.get(`https://horizon-testnet.stellar.org/accounts/${family}`)
  ).json()) as {
    balances: { asset_type: string; balance: string }[];
    num_sponsored: number;
  };
  expect(account.balances.find((b) => b.asset_type === "native")?.balance).toBe("0.0000000");
  expect(account.num_sponsored).toBeGreaterThanOrEqual(2);
});

test.describe("passkey wallet", () => {
  // WebAuthn refuses IP addresses as the relying party, so this runs on localhost.
  test.use({ baseURL: "http://localhost:3000" });

  test("a real transfer where sender and family both sign with passkeys: no seed phrase, no XLM", async ({
    page,
    request,
  }) => {
    const status = (await (await request.get("http://127.0.0.1:3000/api/chain/status")).json()) as {
      enabled: boolean;
    };
    test.skip(!status.enabled, "testnet transfers are off here");
    test.setTimeout(300_000);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    await cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: {
        protocol: "ctap2",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });
    const errors = watchConsole(page);
    await toAmount(page);
    await approve(page);
    await runIn(page, "Stellar testnet");
    await page.getByRole("radio", { name: "Passkey, recommended" }).click();
    await expect(
      page.getByText(/Passkey wallet C\w{3}…\w{4}: a contract that only your passkey can move/),
    ).toBeVisible({ timeout: 60_000 });
    await page.getByRole("radio", { name: "Their passkey" }).click();
    await expect(
      page.getByText(
        /Family passkey wallet C\w{3}…\w{4}: they confirm what arrived with their own passkey/,
      ),
    ).toBeVisible({ timeout: 60_000 });
    await page.locator(".signer").screenshot({ path: `${shots}/12-passkey-review.png` });
    await page.getByRole("button", { name: "Approve this payment" }).click();
    await expect(page.getByText("Did ฿")).toBeVisible({ timeout: 180_000 });
    await expect(
      page.getByRole("link", { name: /view transaction on Stellar Expert/ }),
    ).toHaveCount(4);
    await page.getByRole("button", { name: "Yes, it arrived" }).click();
    await page.getByRole("button", { name: "View receipt" }).click({ timeout: 90_000 });
    await expect(page.getByText(/Recorded on Stellar testnet as receipt \d+/)).toBeVisible();
    expect(errors).toEqual([]);
  });
});

test("choosing Freighter without the extension explains and keeps the test wallet", async ({
  page,
  request,
}) => {
  const status = (await (await request.get("/api/chain/status")).json()) as { enabled: boolean };
  test.skip(!status.enabled, "the wallet choice appears only when testnet transfers are on");
  const errors = watchConsole(page);
  await toAmount(page);
  await approve(page);
  await runIn(page, "Stellar testnet");
  await page.getByRole("radio", { name: "Freighter" }).click();
  await expect(page.getByText(/Freighter is not installed in this browser/)).toBeVisible({
    timeout: 10_000,
  });
  await expect(page.getByRole("radio", { name: "Test wallet", exact: true })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  expect(errors).toEqual([]);
});

test("dark theme and mobile layout render", async ({ page }) => {
  const errors = watchConsole(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "Use dark theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByText(/oracle reading/)).toBeVisible({ timeout: 20_000 });
  // Let the theme's colour transition and the entrance animations finish.
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${shots}/09-mobile-dark.png`, fullPage: true });
  expect(errors).toEqual([]);
});
