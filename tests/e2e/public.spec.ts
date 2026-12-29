import { expect, test } from "@playwright/test";

test.describe("marketing and auth shell", () => {
  test("landing page loads", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveTitle(/Simply Fit/i);
    if (process.env.PLAYWRIGHT_PRODUCTION_BUILD === "1" && test.info().project.name === "desktop-chrome") {
      const stats = await page.evaluate(() => {
        const resources = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
        const scripts = resources.filter(r => new URL(r.name).pathname.endsWith(".js"));
        return {
          scriptKiB: Math.round(scripts.reduce((total, r) => total + r.encodedBodySize, 0) / 1024),
          domReadyMs: Math.round((performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming).domContentLoadedEventEnd),
        };
      });
      console.log("Landing page performance", stats);
      expect(stats.scriptKiB).toBeGreaterThan(0);
      expect(stats.scriptKiB).toBeLessThan(750);
    }
  });

  test("login supports keyboard entry, named controls and narrow screens", async ({ page }) => {
    await page.goto("/login");
    const email = page.getByLabel("Email", { exact: true });
    await email.focus();
    await page.keyboard.press("Tab");
    await expect(page.locator('input[type="password"]')).toBeFocused();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    for (const button of await page.getByRole("button").all()) await expect(button).toHaveAccessibleName(/.+/);
  });

  test("login and signup pages load", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: /welcome back/i })).toBeVisible();
    await page.goto("/signup");
    await expect(page.getByRole("heading", { name: /build your plan/i })).toBeVisible();
  });

  test("cookie preferences persist without tracking signed-out visitors", async ({ page, context, baseURL }) => {
    const analyticsRequests: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.hostname.endsWith(".posthog.com") || url.pathname.startsWith("/ingest/") || url.pathname === "/api/analytics") {
        analyticsRequests.push(request.url());
      }
    });
    const origin = new URL("/", baseURL).origin;
    await context.addCookies([{ name: "ph_test_posthog", value: "legacy", url: origin }]);

    await page.goto("/cookies");
    const prompt = page.getByRole("region", { name: "This website uses cookies" });
    await expect(prompt).toBeVisible();
    expect(analyticsRequests).toEqual([]);
    expect((await context.cookies()).some(({ name }) => name === "ph_test_posthog")).toBe(false);
    await page.evaluate(() => {
      localStorage.setItem("ph_test_posthog", "legacy");
      sessionStorage.setItem("ph_test_window_id", "legacy");
    });
    await prompt.getByRole("button", { name: "Only essentials" }).click();
    await expect(prompt).toBeHidden();
    expect(await context.cookies()).toContainEqual(expect.objectContaining({ name: "sf_analytics_choice", value: "essentials" }));

    await page.reload();
    await expect(prompt).toBeHidden();
    expect(await page.evaluate(() => [localStorage.getItem("ph_test_posthog"), sessionStorage.getItem("ph_test_window_id")])).toEqual([null, null]);
    expect(analyticsRequests).toEqual([]);

    await page.getByRole("button", { name: "Cookie preferences" }).click();
    await prompt.getByRole("button", { name: "Accept all" }).click();
    await expect(prompt).toBeHidden();
    expect(await context.cookies()).toContainEqual(expect.objectContaining({ name: "sf_analytics_choice", value: "all" }));
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: /welcome back/i })).toBeVisible();
    expect(analyticsRequests).toEqual([]);
    await page.goto("/cookies");

    await page.getByRole("button", { name: "Cookie preferences" }).click();
    await prompt.getByRole("button", { name: "Only essentials" }).click();
    await page.reload();
    await page.goto("/login");
    await expect(prompt).toBeHidden();
    await expect(page.getByRole("heading", { name: /welcome back/i })).toBeVisible();
    expect(analyticsRequests).toEqual([]);
    expect((await context.cookies()).some(({ name }) => name.startsWith("ph_"))).toBe(false);
  });
});
