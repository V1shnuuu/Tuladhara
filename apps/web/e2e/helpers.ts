import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

export const shots = "test-results/scenes";

export function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  // A sponsored account is signed with the operator's next sequence number; when
  // another visitor's transaction takes it first, the route answers 409 with
  // retry and the page builds it again. The browser logs that 409; it is not an error.
  let retries = 0;
  page.on("response", (r) => {
    if (r.status() === 409 && r.url().includes("/api/chain/sponsor"))
      void r
        .json()
        .then((b: { retry?: boolean }) => {
          if (!b.retry) return;
          // The console message may have come first.
          const i = errors.findIndex((e) => /status of 409/.test(e));
          if (i >= 0) errors.splice(i, 1);
          else retries++;
        })
        .catch(() => undefined);
  });
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    if (/status of 409/.test(m.text()) && retries > 0) {
      retries--;
      return;
    }
    errors.push(m.text());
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
  await expect(
    page.getByRole("heading", { name: "How much, and how far from market?" }),
  ).toBeVisible();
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

/** No WCAG 2.1 A or AA violations on the page as it stands. */
export async function scan(page: Page, scene: string): Promise<void> {
  await page.waitForTimeout(300);
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  const summary = violations.map(
    (v) =>
      `${scene}: ${v.id} (${v.impact}) ${v.help}\n    ${v.nodes
        .map((n) => n.target.join(" "))
        .slice(0, 4)
        .join("\n    ")}`,
  );
  expect(summary, summary.join("\n")).toEqual([]);
}
