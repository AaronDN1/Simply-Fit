// Provisions a confirmed local user and runs the hosted Playwright project.
import { execFileSync, spawnSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";

const npx = process.platform === "win32" ? "npx.cmd" : "npx";
let status;
try {
  const raw = execFileSync(npx, ["supabase", "status", "-o", "json"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], shell: process.platform === "win32" });
  status = JSON.parse(raw.slice(raw.indexOf("{")));
} catch {
  console.error("Start Docker and run `npx supabase start` first.");
  process.exit(1);
}

const url = status.API_URL;
if (!url || !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url)) {
  console.error("Refusing hosted e2e against non-local Supabase.");
  process.exit(1);
}

const service = createClient(url, status.SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const email = `e2e-${randomUUID()}@example.test`;
const password = randomUUID();
const created = await service.auth.admin.createUser({ email, password, email_confirm: true });
if (created.error || !created.data.user) {
  console.error(created.error?.message ?? "createUser failed");
  process.exit(1);
}

const port = process.env.PLAYWRIGHT_PORT ?? "3110";
const env = {
  ...process.env,
  E2E_SUPABASE_URL: url,
  E2E_SUPABASE_ANON_KEY: status.ANON_KEY,
  E2E_SUPABASE_SERVICE_KEY: status.SERVICE_ROLE_KEY,
  E2E_EMAIL: email,
  E2E_PASSWORD: password,
  PLAYWRIGHT_PORT: port,
  PLAYWRIGHT_BASE_URL: `http://127.0.0.1:${port}`,
  PLAYWRIGHT_PRODUCTION_BUILD: "1",
  PLAYWRIGHT_DEMO: "",
  PLAYWRIGHT_SKIP_SERVER: "",
};

try {
  const browser = process.env.E2E_WEBKIT === "1" ? "hosted-webkit" : "hosted";
  const result = spawnSync(npx, ["playwright", "test", "--project=" + browser, "--project=api"], {
    stdio: "inherit",
    shell: process.platform === "win32",
    env,
  });
  process.exitCode = result.status ?? 1;
} finally {
  const removed = await service.auth.admin.deleteUser(created.data.user.id);
  // The account-deletion journey may already have removed this fixture.
  if (removed.error && removed.error.status !== 404) {
    console.error("Could not clean up the local browser-test account.");
    process.exitCode = 1;
  }
}
