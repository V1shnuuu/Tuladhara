import { expect, test, type Page } from "@playwright/test";

const shots = "test-results/scenes";

function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

async function toAmount(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /See the rate before you send/ })).toBeVisible();
  await expect(page.getByText(/oracle reading/)).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: `${shots}/01-home.png`, fullPage: true });
  await page.getByRole("button", { name: "Send money" }).click();
  await expect(page.getByRole("heading", { name: "Who are you sending to?" })).toBeVisible();
  await page.getByRole("button", { name: "Use a sample PromptPay code" }).click();
  await expect(page.getByText("SOMCHAI JAIDEE")).toBeVisible();
  await page.screenshot({ path: `${shots}/02-recipient.png`, fullPage: true });
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("heading", { name: "How much, and how far from market?" })).toBeVisible();
}

async function waitForQuote(page: Page) {
  await expect(page.getByRole("timer")).toBeVisible({ timeout: 15_000 });
}

async function approve(page: Page) {
  await waitForQuote(page);
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await expect(page.getByRole("heading", { name: "SOMCHAI JAIDEE receives" })).toBeVisible();
}

test("send, family confirms, receipt", async ({ page }) => {
  const errors = watchConsole(page);
  await toAmount(page);
  await waitForQuote(page);
  await expect(page.getByText("Within your limit", { exact: true })).toBeVisible();
  await page.screenshot({ path: `${shots}/03-amount.png`, fullPage: true });
  await approve(page);
  await page.getByRole("button", { name: "Under the hood" }).click();
  await expect(page.getByText("Checks that will run when you approve")).toBeVisible();
  await page.screenshot({ path: `${shots}/04-review.png`, fullPage: true });
  await page.getByRole("button", { name: "Approve this payment" }).click();
  await expect(page.getByRole("heading", { name: "Your payment is on its way." })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("Did ฿")).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: `${shots}/05-track.png`, fullPage: true });
  await page.getByRole("button", { name: "Yes, it arrived" }).click();
  await page.getByRole("button", { name: "View receipt" }).click({ timeout: 10_000 });
  await expect(page.getByRole("heading", { name: "Here is what really arrived." })).toBeVisible();
  await expect(page.getByRole("img", { name: "confirmed by family" })).toBeVisible();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${shots}/06-receipt.png`, fullPage: true });
  await page.getByRole("button", { name: "Spread Board" }).first().click();
  await expect(page.getByRole("heading", { name: "The Spread Board" })).toBeVisible();
  await expect(page.getByRole("table")).toBeVisible();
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
  await expect(page.getByRole("heading", { name: "This offer is worse than your limit" })).toBeVisible();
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
  await expect(page.getByRole("heading", { name: "This offer is below your minimum" })).toBeVisible();
  await page.getByRole("button", { name: /^Lower my minimum to/ }).click();
  await expect(page.getByRole("heading", { name: "How much, and how far from market?" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("payout times out and the sender reclaims", async ({ page }) => {
  const errors = watchConsole(page);
  await toAmount(page);
  await approve(page);
  await page.getByRole("button", { name: "Under the hood" }).click();
  await page.getByRole("radio", { name: "Payout fails" }).click();
  await page.getByRole("button", { name: "Approve this payment" }).click();
  await page.getByRole("button", { name: /^Reclaim/ }).click({ timeout: 30_000 });
  await page.getByRole("button", { name: "View receipt" }).click({ timeout: 10_000 });
  await expect(page.getByRole("heading", { name: "Your money came back." })).toBeVisible();
  await expect(page.getByRole("img", { name: "refunded in full" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("a shortfall goes to a reviewer", async ({ page }) => {
  const errors = watchConsole(page);
  await toAmount(page);
  await approve(page);
  await page.getByRole("button", { name: "Approve this payment" }).click();
  await page.getByRole("button", { name: "It was less" }).click({ timeout: 20_000 });
  await page.getByRole("button", { name: "Send to a reviewer" }).click();
  await expect(page.getByText("A reviewer is checking")).toBeVisible();
  await page.getByRole("button", { name: "View receipt" }).click({ timeout: 15_000 });
  await expect(page.getByRole("img", { name: "decided by reviewer" })).toBeVisible();
  await expect(page.getByText("Returned for the gap")).toBeVisible();
  expect(errors).toEqual([]);
});

test("dark theme and mobile layout render", async ({ page }) => {
  const errors = watchConsole(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "Use dark theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByText(/oracle reading/)).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: `${shots}/09-mobile-dark.png`, fullPage: true });
  expect(errors).toEqual([]);
});
