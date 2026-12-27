// Ensures operator-facing env vars stay documented in .env.example.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const example = readFileSync(path.join(root, ".env.example"), "utf8");
const documented = new Set(
  example
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => line.split("=")[0]?.trim())
    .filter(Boolean),
);

/** Production / staging knobs referenced in src or scripts that operators must find in .env.example. */
const required = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "ENABLE_HOSTED_AI",
  "OPENAI_API_KEY",
  "AI_STATE_SECRET",
  "AI_PROVIDER_DAY_LIMIT",
  "OPENAI_MODEL",
  "OPENAI_REASONING_EFFORT",
  "POSTHOG_PROJECT_TOKEN",
  "POSTHOG_HOST",
  "NEXT_PUBLIC_SITE_URL",
  "LEGAL_OPERATOR_NAME",
  "LEGAL_OPERATOR_LOCATION",
  "LEGAL_OPERATOR_ADDRESS",
  "READINESS_TOKEN",
  "ERROR_ALERT_EMAIL",
  "ERROR_ALERT_WEBHOOK",
  "ADMIN_EMAILS",
  "STRIPE_SECRET_KEY",
  "ENABLE_LIVE_BILLING",
  "STRIPE_WEBHOOK_SECRET",
  "STRIPE_WEBHOOK_SECRET_LOCAL",
  "RESEND_API_KEY",
  "EMAIL_FROM",
];

const missing = required.filter((name) => !documented.has(name));
if (missing.length) {
  console.error(`.env.example is missing documented keys:\n${missing.map((k) => `  - ${k}`).join("\n")}`);
  process.exit(1);
}

console.log(`.env.example documents ${required.length} required operator keys.`);