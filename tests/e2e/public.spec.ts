import { expect, test } from "@playwright/test";

test.describe("marketing and auth shell", () => {
  test("landing page loads", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveTitle(/Simply Fit/i);
  });

  test("login and signup pages load", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: /welcome back/i })).toBeVisible();
    await page.goto("/signup");
    await expect(page.getByRole("heading", { name: /build your plan/i })).toBeVisible();
  });
});