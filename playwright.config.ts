import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.PLAYWRIGHT_PORT ?? 3110);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid Playwright port");
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? `http://127.0.0.1:${port}`;
const productionBuild = process.env.PLAYWRIGHT_PRODUCTION_BUILD === "1";
const bundler = (process.env.PLAYWRIGHT_WEBPACK === "1" || (process.platform === "win32" && process.env.PLAYWRIGHT_WEBPACK !== "0")) ? " --webpack" : "";
const demo = process.env.PLAYWRIGHT_DEMO === "1";
const launch = (argv: string) => `npx next ${argv} --hostname 127.0.0.1 --port ${port}`;

/** Mirrors CI: configured Supabase without real credentials so signed-out API calls get 401. Use e2e-hosted for real local auth. */
const serverEnv: Record<string, string> = {
  // NEXT_PUBLIC_* values are inlined. Keep configured and demo runs in separate build caches.
  NEXT_DIST_DIR: demo ? ".next-e2e-demo" : ".next-e2e",
  NEXT_PUBLIC_SUPABASE_URL: demo ? "" : process.env.E2E_SUPABASE_URL ?? "https://example.supabase.co",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: demo ? "" : process.env.E2E_SUPABASE_ANON_KEY ?? "public-anon-key-for-e2e",
  SUPABASE_SERVICE_ROLE_KEY: demo ? "" : process.env.E2E_SUPABASE_SERVICE_KEY ?? "",
  NEXT_PUBLIC_SITE_URL: baseURL,
  POSTHOG_PROJECT_TOKEN: "",
  AI_PROVIDER_DAY_LIMIT: "0",
  ENABLE_HOSTED_AI: "false",
  READINESS_TOKEN: "local-e2e-monitor-token-only-for-tests",
  OPENAI_API_KEY: "",
  STRIPE_SECRET_KEY: "",
  STRIPE_WEBHOOK_SECRET: "",
  STRIPE_WEBHOOK_SECRET_LOCAL: "",
  RESEND_API_KEY: "",
  ERROR_ALERT_WEBHOOK: "",
  ERROR_ALERT_EMAIL: "",
  ENABLE_LIVE_BILLING: "false",
  NEXT_TELEMETRY_DISABLED: "1",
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
      name: "mobile-webkit",
      testMatch: /public\.spec\.ts/,
      use: { ...devices["iPhone 13"] },
    },
    {
      name: "hosted",
      testMatch: /hosted\.spec\.ts/,
      use: { ...devices["Pixel 7"] },
    },
    {
      name: "hosted-webkit",
      testMatch: /hosted\.spec\.ts/,
      use: { ...devices["iPhone 13"] },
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
        command: productionBuild ? `npx next build${bundler} && ${launch("start")}` : launch("dev" + bundler),
        url: `${baseURL}/api/health`,
        reuseExistingServer: false,
        timeout: 180_000,
        env: { ...inheritedEnv, ...serverEnv },
      },
});
