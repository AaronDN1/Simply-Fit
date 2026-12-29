// Production build with the same public Supabase placeholders CI uses.
import { spawnSync } from "node:child_process";

const env = {
  ...process.env,
  NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL ?? "https://ci-placeholder.supabase.co",
  NEXT_PUBLIC_SUPABASE_ANON_KEY:
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.ci1wbGFjZWhvbGRlciJ9.ci",
};

const npm = process.platform === "win32" ? "npm.cmd" : "npm";
// Windows workers can exit before Turbopack initializes CSS. Keep the deployment build unchanged.
const args = process.platform === "win32" ? ["run", "build", "--", "--webpack"] : ["run", "build"];
const result = spawnSync(npm, args, { stdio: "inherit", shell: process.platform === "win32", env });
process.exit(result.status ?? 1);