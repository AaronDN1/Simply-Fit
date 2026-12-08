import { expect, test } from "@playwright/test";

/** Runs against E2E_PRODUCTION_URL (default https://www.smplyfit.com). No local dev server required when PLAYWRIGHT_SKIP_SERVER=1. */

test.describe("production smoke", () => {
  test("health and legal endpoints", async ({ request }) => {
    const health = await request.get("/api/health");
    expect(health.status()).toBe(200);
    await expect(health.json()).resolves.toMatchObject({ ok: true });

    const legal = await request.get("/api/legal/required");
    expect(legal.status()).toBe(200);
  });

  test("login page renders", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: /welcome back/i })).toBeVisible();
  });
});