// Provisions a confirmed local user and runs the hosted Playwright project.
import { execFileSync, spawnSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";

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
const email = `e2e-${Date.now()}@example.test`;
const password = "local-e2e-password-1";
const created = await service.auth.admin.createUser({ email, password, email_confirm: true });
if (created.error || !created.data.user) {
  console.error(created.error?.message ?? "createUser failed");
  process.exit(1);
}

const onboarded = await service
  .from("profiles")
  .update({ intake: { age: 30 }, onboarded_at: new Date().toISOString() })
  .eq("id", created.data.user.id);
if (onboarded.error) console.warn("profile onboard warning:", onboarded.error.message);

const port = process.env.PLAYWRIGHT_PORT ?? "3110";
const env = {
  ...process.env,
  E2E_SUPABASE_URL: url,
  E2E_SUPABASE_ANON_KEY: status.ANON_KEY,
  E2E_SUPABASE_SERVICE_KEY: status.SERVICE_ROLE_KEY,
  E2E_EMAIL: email,
  E2E_PASSWORD: password,
  PLAYWRIGHT_PORT: port,
};

console.log(`Hosted e2e user ${email} (id ${created.data.user.id})`);

const result = spawnSync(npx, ["playwright", "test", "--project=hosted", "--project=api"], {
  stdio: "inherit",
  shell: process.platform === "win32",
  env,
});
process.exit(result.status ?? 1);