import { expect, test } from "@playwright/test";

/** Browser-only demo mode. PLAYWRIGHT_DEMO=1 starts with no Supabase configuration. */
test.describe("local demo persona", () => {
  test.skip(process.env.PLAYWRIGHT_DEMO !== "1", "Set PLAYWRIGHT_DEMO=1 to run browser demo tests.");

  test("explore sample data reaches today", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("button", { name: /explore with sample data/i }).click();
    await expect(page).toHaveURL(/\/today/, { timeout: 30_000 });
  });
});
