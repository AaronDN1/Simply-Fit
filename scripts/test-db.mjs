// Runs the database permission tests against the local Supabase stack only.
// Start it first with `npx supabase start`. Refuses any non-local URL.
import { execFileSync, spawnSync } from "node:child_process";

const npx = process.platform === "win32" ? "npx.cmd" : "npx";
let status;
try {
  const raw = execFileSync(npx, ["supabase", "status", "-o", "json"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], shell: process.platform === "win32" });
  status = JSON.parse(raw.slice(raw.indexOf("{")));
} catch {
  console.error("Local Supabase is not running. Start Docker, then run `npx supabase start`.");
  process.exit(1);
}

const url = status.API_URL;
if (!url || !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url)) {
  console.error(`Refusing to run database tests against ${url ?? "an unknown URL"}. Only the local stack is allowed.`);
  process.exit(1);
}

const result = spawnSync(npx, ["vitest", "run", "tests/db"], {
  stdio: "inherit",
  shell: process.platform === "win32",
  env: {
    ...process.env,
    LOCAL_SUPABASE_URL: url,
    LOCAL_SUPABASE_ANON_KEY: status.ANON_KEY,
    LOCAL_SUPABASE_SERVICE_KEY: status.SERVICE_ROLE_KEY,
  },
});
process.exit(result.status ?? 1);
