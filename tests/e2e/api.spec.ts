import { expect, test } from "@playwright/test";

test.describe("public API smoke", () => {
  test("health returns ok", async ({ request }) => {
    const res = await request.get("/api/health");
    expect(res.status()).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ ok: true });
  });

  test("legal versions are readable", async ({ request }) => {
    const res = await request.get("/api/legal/required");
    expect(res.status()).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(typeof body.terms === "string" || body.terms === null).toBe(true);
    expect(typeof body.privacy === "string" || body.privacy === null).toBe(true);
  });

  test("public metadata is discoverable and native health import is closed", async ({ request }) => {
    expect((await request.get("/sitemap.xml")).status()).toBe(200);
    expect((await request.get("/robots.txt")).status()).toBe(200);
    expect((await request.get("/icon.svg")).status()).toBe(200);
    expect((await request.post("/api/health/ingest", { data: { platform: "apple_health" } })).status()).toBe(503);
  });
});

test.describe("adversarial API", () => {
  test("signed-out AI coach is unauthorized", async ({ request }) => {
    const res = await request.post("/api/ai/coach", {
      headers: { "content-type": "application/json" },
      data: { request: "Upper day", profile: { goal: "build_muscle", experience: "new", equipment: "bodyweight", trainingStyle: "hypertrophy", liftingDays: 3, sessionMinutes: 45 } },
    });
    expect(res.status()).toBe(401);
  });

  test("signed-out nutrition is unauthorized", async ({ request }) => {
    const res = await request.post("/api/ai/nutrition", {
      headers: { "content-type": "application/json" },
      data: { messages: [{ role: "user", content: "2 eggs" }] },
    });
    expect(res.status()).toBe(401);
  });

  test("cross-site account delete without bearer is not blocked by origin alone when no cookie", async ({ request }) => {
    const res = await request.post("/api/account/delete", {
      headers: { "content-type": "application/json", origin: "https://evil.example" },
    });
    expect([401, 400]).toContain(res.status());
  });

  test("cross-site cookie export and writes are blocked", async ({ request }) => {
    const crossSite = { cookie: "fake-session=1", "sec-fetch-site": "cross-site" };
    expect((await request.get("/api/account/export", { headers: crossSite })).status()).toBe(403);
    expect(
      (
        await request.post("/api/account/consent", {
          headers: { ...crossSite, "content-type": "application/json" },
          data: { source: "gate", versions: { terms: "x", privacy: "y" } },
        })
      ).status(),
    ).toBe(403);
    expect(
      (
        await request.post("/api/ai/nutrition", {
          headers: { ...crossSite, "content-type": "application/json" },
          data: { messages: [{ role: "user", content: "2 eggs" }] },
        })
      ).status(),
    ).toBe(403);
  });
});
