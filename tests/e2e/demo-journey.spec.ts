import { expect, test } from "@playwright/test";
import { buildDemoSnapshot } from "../../src/lib/data/seed";
import { REQUIRED_LEGAL, type AcceptedLegal } from "../../src/lib/legal";

/** Browser-only demo mode. PLAYWRIGHT_DEMO=1 starts with no Supabase configuration. */
test.describe("local demo persona", () => {
  test.skip(process.env.PLAYWRIGHT_DEMO !== "1", "Set PLAYWRIGHT_DEMO=1 to run browser demo tests.");

  test("explore sample data reaches today", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByRole("region", { name: "This website uses cookies" })).toBeVisible();
    await page.getByRole("button", { name: /explore with sample data/i }).click();
    await expect(page).toHaveURL(/\/today/, { timeout: 30_000 });
  });

  test("weekly review moves a workout, updates Training, and remembers the choice", async ({ page }) => {
    const account = { id: "weekly-review-demo", email: "weekly-review@example.test", name: "Alex", passwordHash: "unused" };
    const sample = buildDemoSnapshot(account.id, account.email, account.name);
    sample.profile.onboardedAt = "2026-11-22T12:00:00";
    sample.profile.settings.legal = {
      acceptedAt: sample.profile.onboardedAt,
      version: REQUIRED_LEGAL.terms,
      documents: Object.fromEntries(Object.entries(REQUIRED_LEGAL).filter(([, version]) => version)) as AcceptedLegal,
    };
    sample.profile.split!.days = Array.from({ length: 7 }, (_, index) => ({
      id: index === 4 ? "lower" : `rest-${index}`, name: index === 4 ? "Lower body" : "Rest",
      focus: "", isRest: index !== 4, exercises: [],
    }));
    sample.workouts = ["2026-11-28", "2026-12-05"].map((date) => ({
      id: date, date, dayId: "lower", dayName: "Lower body", sets: [], notes: "",
      startedAt: `${date}T17:00:00Z`, completedAt: `${date}T17:30:00Z`,
    }));

    await page.clock.setFixedTime(new Date(2026, 11, 7, 12));
    await page.addInitScript(({ account, sample }) => {
      const key = `simplyfit:data:${account.id}`;
      if (localStorage.getItem(key)) return;
      localStorage.setItem("simplyfit:accounts", JSON.stringify([account]));
      localStorage.setItem("simplyfit:session", account.id);
      localStorage.setItem(key, JSON.stringify(sample));
    }, { account, sample });
    await page.goto("/today");
    await page.getByRole("link", { name: "Review last week" }).click();
    await expect(page).toHaveURL(/\/progress#weekly-review$/);
    const review = page.locator("#weekly-review");
    await expect(review.getByText(/logged Lower body on Saturday/i)).toBeVisible();
    await review.getByRole("button", { name: "Try it for one week" }).click();
    await expect(review.getByRole("status")).toContainText("Lower body moved to Saturday");

    await page.goto("/training");
    await expect(page.getByRole("listitem").filter({ hasText: /^Fri/ })).toContainText("Rest");
    await expect(page.getByRole("listitem").filter({ hasText: /^Sat/ })).toContainText("Lower body");
    await page.goto("/today");
    await expect(page.getByRole("heading", { name: /good (morning|afternoon|evening)/i })).toBeVisible();
    await expect(page.getByRole("link", { name: "Review last week" })).toHaveCount(0);

    await page.goto("/progress#weekly-review");
    await review.getByRole("button", { name: "Undo change" }).click();
    await expect(review.getByRole("button", { name: "Try it for one week" })).toBeVisible();
  });
});
