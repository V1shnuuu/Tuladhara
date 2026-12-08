import { expect, type Page } from "@playwright/test";

export const shots = "test-results/scenes";

export function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

export async function toAmount(page: Page) {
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

export async function waitForQuote(page: Page) {
  await expect(page.getByRole("timer")).toBeVisible({ timeout: 15_000 });
}

/** Pick where the payment runs, from the Review scene's "Under the hood" panel. */
export async function runIn(page: Page, where: "Stellar testnet" | "Instant preview") {
  const toggle = page.getByRole("button", { name: "Under the hood" });
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await page.getByRole("radio", { name: where }).click();
}

export async function approve(page: Page) {
  await waitForQuote(page);
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await expect(page.getByRole("heading", { name: "SOMCHAI JAIDEE receives" })).toBeVisible();
}
