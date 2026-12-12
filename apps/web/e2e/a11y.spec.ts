import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { runIn, toAmount, waitForQuote } from "./helpers";

// Every scene is scanned against WCAG 2.1 A and AA in both themes. Reduced
// motion makes scenes render in their final state, so contrast is never
// measured halfway through a fade.
test.use({ reducedMotion: "reduce" });

async function scan(page: Page, scene: string): Promise<void> {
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

for (const theme of ["light", "dark"] as const) {
  test(`every scene meets WCAG 2.1 AA (${theme})`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.addInitScript((t) => localStorage.setItem("theme", t), theme);

    await page.goto("/");
    await expect(page.getByText(/oracle reading/)).toBeVisible({ timeout: 20_000 });
    await scan(page, "home");

    await toAmount(page);
    await waitForQuote(page);
    await scan(page, "amount");

    await page.getByRole("slider").fill("10");
    await page.getByRole("button", { name: "See your options" }).click({ timeout: 15_000 });
    await expect(
      page.getByRole("heading", { name: "This offer is worse than your limit" }),
    ).toBeVisible();
    await scan(page, "refused");
    await page.getByRole("button", { name: /^Raise my limit to/ }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await scan(page, "refused-dialog");
    await page.getByRole("button", { name: /and review$/ }).click();

    await expect(page.getByRole("heading", { name: "SOMCHAI JAIDEE receives" })).toBeVisible();
    await runIn(page, "Instant preview");
    await scan(page, "review");

    await page.getByRole("button", { name: "Approve this payment" }).click();
    await expect(page.getByText("Did ฿")).toBeVisible({ timeout: 20_000 });
    await scan(page, "track");

    await page.getByRole("button", { name: "Yes, it arrived" }).click();
    await page.getByRole("button", { name: "View receipt" }).click({ timeout: 10_000 });
    await expect(
      page.getByRole("heading", { name: "Here is the record of this payment." }),
    ).toBeVisible();
    await scan(page, "receipt");

    await page.getByRole("button", { name: "Spread Board" }).first().click();
    await expect(page.getByRole("table")).toBeVisible();
    await scan(page, "board");
  });
}

test("the testnet wallet choice meets WCAG 2.1 AA", async ({ page, request }) => {
  const status = (await (await request.get("/api/chain/status")).json()) as { enabled: boolean };
  test.skip(!status.enabled, "the wallet choice appears only when testnet transfers are on");
  await toAmount(page);
  await waitForQuote(page);
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await runIn(page, "Stellar testnet");
  await scan(page, "review (testnet, test wallet)");
  await page.getByRole("radio", { name: "Freighter" }).click();
  await expect(page.getByText(/Freighter is not installed/)).toBeVisible({ timeout: 10_000 });
  await scan(page, "review (Freighter not installed)");
});
