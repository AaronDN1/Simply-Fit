import { expect, test } from "@playwright/test";

/** Browser-only demo mode (no Supabase URL). Default e2e uses placeholder Supabase; run with PLAYWRIGHT_DEMO=1 and empty Supabase env to enable. */
test.describe("local demo persona", () => {
  test.skip(!process.env.PLAYWRIGHT_DEMO, "Set PLAYWRIGHT_DEMO=1 and blank E2E_SUPABASE_URL to run browser demo tests.");

  test("explore sample data reaches today", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("button", { name: /explore with sample data/i }).click();
    await expect(page).toHaveURL(/\/today/, { timeout: 30_000 });
  });
});