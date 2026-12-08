import { expect, test } from "@playwright/test";

const email = process.env.E2E_EMAIL ?? "";
const password = process.env.E2E_PASSWORD ?? "";

test.describe("hosted Supabase persona", () => {
  test.skip(!email || !password, "Set E2E_EMAIL and E2E_PASSWORD (see npm run test:e2e:hosted)");

  test("returning user signs in and lands on today", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: /^sign in$/i }).click();
    await page.waitForURL(/\/(today|onboarding)/, { timeout: 45_000 });
    if (page.url().includes("/onboarding")) {
      test.info().annotations.push({ type: "note", description: "User not onboarded; onboarding gate shown as expected for fresh account." });
      return;
    }
    await expect(page).toHaveURL(/\/today/);
  });
});