import { expect, test } from "@playwright/test";

const email = process.env.E2E_EMAIL ?? "";
const password = process.env.E2E_PASSWORD ?? "";

test("a new user at 16 can onboard, log a day, export their account, and delete it", async ({ page, request }) => {
  test.skip(!email || !password, "Run with npm run test:e2e:hosted");
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && /content security policy/i.test(message.text())) errors.push(message.text());
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect((await request.get("/api/health/ready")).status()).toBe(404);
  expect((await request.get("/api/health/ready", { headers: { authorization: "Bearer local-e2e-monitor-token-only-for-tests" } })).status()).toBe(200);
  const initial = await page.goto("/login");
  const csp = initial?.headers()["content-security-policy"] ?? "";
  expect(csp).toMatch(/script-src [^;]*'nonce-[^']+'[^;]*'strict-dynamic'/);
  expect(csp.match(/script-src[^;]*/)?.[0]).not.toContain("unsafe-inline");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: /^sign in$/i }).click();

  await expect(page.getByRole("heading", { name: "Before you continue" })).toBeVisible();
  await page.getByText("Manage my account without accepting").click();
  await expect(page.getByRole("button", { name: "Download my data" })).toBeVisible();
  const stale = await page.request.post("/api/account/consent", {
    headers: { origin: new URL(page.url()).origin },
    data: { source: "gate", versions: { terms: "stale", privacy: "stale" } },
  });
  expect(stale.status()).toBe(409);
  await page.getByRole("checkbox", { name: /terms of service/i }).check();
  await page.getByRole("checkbox", { name: /privacy policy/i }).check();
  await page.getByRole("button", { name: "I agree" }).click();

  await expect(page).toHaveURL(/\/onboarding/);
  const checkout = await page.request.post("/api/billing/checkout", {
    headers: { origin: new URL(page.url()).origin },
    data: { plan: "paid" },
  });
  expect(checkout.status()).toBe(409);
  await expect(checkout.json()).resolves.toMatchObject({ needsOnboarding: true });

  const goal = page.getByRole("radio", { name: /^lose fat/i });
  await goal.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("radio", { name: /^build muscle/i })).toBeChecked();
  await page.keyboard.press("ArrowLeft");
  await expect(goal).toBeChecked();
  const advance = page.getByRole("button", { name: "Continue", exact: true });
  const formError = page.locator("footer").getByRole("alert");
  await advance.click();
  await expect(page.getByRole("heading", { name: "A little about you" })).toBeVisible();
  await advance.click();
  await expect(formError).toContainText("Enter your age");
  await page.getByRole("spinbutton", { name: /age/i }).fill("15");
  await advance.click();
  await expect(formError).toContainText("16 to 90");
  await page.getByRole("spinbutton", { name: /age/i }).fill("16");
  await page.getByRole("spinbutton", { name: /^height/i }).fill("69");
  await page.getByRole("spinbutton", { name: /current weight/i }).fill("175");
  await advance.click();
  for (const heading of ["How do you train now?", "Activity and sleep", "How do you like to eat?"]) {
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
    await advance.click();
  }
  await expect(page.getByRole("heading", { name: "Your pace and priorities" })).toBeVisible();
  await expect(page.getByText("Your plan will aim to maintain your weight.", { exact: false })).toBeVisible();
  const before = await page.request.get("/api/account/export");
  await expect(before.json()).resolves.toMatchObject({ profile: { onboardedAt: null, intake: null } });
  await page.getByRole("button", { name: "Build my plan" }).click();
  await page.getByRole("button", { name: "Choose a plan" }).click();
  await expect(page.getByRole("heading", { name: "Start with Free" })).toBeVisible();
  await page.getByRole("button", { name: "Start free" }).click();
  await expect(page).toHaveURL(/\/plan\?welcome=1/);
  const youthCheckout = await page.request.post("/api/billing/checkout", {
    headers: { origin: new URL(page.url()).origin },
    data: { plan: "paid" },
  });
  expect(youthCheckout.status()).toBe(403);
  expect(await youthCheckout.json()).toEqual({ error: "Paid subscriptions are available from age 18. You can use your plan on Free." });
  const reason = page.getByRole("button", { name: "Why this plan" });
  await expect(reason).toHaveAttribute("aria-expanded", "false");
  await reason.click();
  await expect(reason).toHaveAttribute("aria-expanded", "true");

  await page.goto("/nutrition");
  await expect(page.getByRole("button", { name: "Log a meal manually" })).toBeVisible();
  const openFood = page.getByRole("button", { name: "Add manually" });
  await openFood.focus();
  await openFood.click();
  const food = page.getByRole("dialog", { name: "Add food manually" });
  await expect(food).toBeVisible();
  await expect(food.getByRole("button", { name: "Close" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(food).toBeHidden();
  await expect(openFood).toBeFocused();
  await openFood.click();
  await food.getByRole("textbox", { name: "Name", exact: true }).fill("Test oats");
  await food.getByRole("spinbutton", { name: /calories/i }).fill("150");
  await food.getByRole("button", { name: "Add food", exact: true }).click();
  await expect(page.getByText("Test oats", { exact: true })).toBeVisible();

  await page.goto("/activity");
  await page.getByRole("spinbutton", { name: "Steps" }).fill("7654");
  await page.locator("#steps").getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Steps updated")).toBeVisible();
  await page.goto("/today");
  await page.getByRole("button", { name: /^Weight /i }).click();
  const weight = page.getByRole("dialog", { name: "Weight", exact: true });
  await weight.getByRole("spinbutton", { name: "Weight" }).fill("174");
  await weight.getByRole("button", { name: "Save" }).click();
  await expect(weight).toBeHidden();

  await page.goto("/training");
  const workout = page.getByRole("button", { name: "Start workout" });
  const override = page.getByRole("button", { name: /train .* anyway/i }).first();
  await expect(workout.or(override)).toBeVisible();
  if (await override.isVisible()) await override.click();
  await workout.click();
  await page.getByRole("button", { name: "Mark set done", exact: true }).first().click();
  await page.getByRole("button", { name: "Finish workout" }).click();
  await expect(page.getByRole("button", { name: "Edit this workout" })).toBeVisible();

  const exported = await page.request.get("/api/account/export");
  expect(exported.status()).toBe(200);
  expect(exported.headers()["cache-control"]).toContain("no-store");
  const data = await exported.json();
  expect(data.complete).toBe(true);
  expect(data.profile).toMatchObject({ intake: { age: 16, bodyConfirmed: true }, settings: { access: { plan: "free" } } });
  expect(data.profile.plan.levers.weeklyRateKg).toBeGreaterThanOrEqual(0);
  expect(data.foods).toEqual(expect.arrayContaining([expect.objectContaining({ name: "Test oats" })]));
  expect(data.daily).toEqual(expect.arrayContaining([expect.objectContaining({ steps: 7654, weightSource: "manual" })]));
  expect(data.workouts).toEqual(expect.arrayContaining([expect.objectContaining({ completedAt: expect.any(String) })]));
  expect(errors).toEqual([]);

  const removed = await page.request.post("/api/account/delete", { headers: { origin: new URL(page.url()).origin } });
  expect(removed.status()).toBe(200);
  expect((await page.request.get("/api/account/export")).status()).toBe(401);
});
