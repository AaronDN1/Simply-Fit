import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.PLAYWRIGHT_PORT ?? 3110);
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? `http://localhost:${port}`;

/** Mirrors CI: configured Supabase without real credentials so signed-out API calls get 401. Use e2e-hosted for real local auth. */
const serverEnv: Record<string, string> = {
  NEXT_PUBLIC_SUPABASE_URL: process.env.E2E_SUPABASE_URL ?? "https://example.supabase.co",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.E2E_SUPABASE_ANON_KEY ?? "public-anon-key-for-e2e",
  SUPABASE_SERVICE_ROLE_KEY: process.env.E2E_SUPABASE_SERVICE_KEY ?? "",
};

const inheritedEnv: Record<string, string> = {};
for (const [key, value] of Object.entries(process.env)) {
  if (typeof value === "string") inheritedEnv[key] = value;
}

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? "github" : "list",
  timeout: 60_000,
  use: {
    baseURL,
    trace: "on-first-retry",
  },
  projects: [
    { name: "api", testMatch: /api\.spec\.ts/ },
    {
      name: "desktop-chrome",
      testIgnore: [/api\.spec\.ts/, /production\.spec\.ts/, /hosted\.spec\.ts/],
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "mobile-chrome",
      testIgnore: [/api\.spec\.ts/, /production\.spec\.ts/, /hosted\.spec\.ts/],
      use: { ...devices["Pixel 7"] },
    },
    {
      name: "hosted",
      testMatch: /hosted\.spec\.ts/,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "production",
      testMatch: /production\.spec\.ts/,
      use: { baseURL: process.env.E2E_PRODUCTION_URL ?? "https://www.smplyfit.com" },
    },
  ],
  webServer: process.env.PLAYWRIGHT_SKIP_SERVER
    ? undefined
    : {
        command: `npx next dev -p ${port}`,
        url: `${baseURL}/api/health`,
        reuseExistingServer: !process.env.CI,
        timeout: 180_000,
        env: { ...inheritedEnv, ...serverEnv },
      },
});