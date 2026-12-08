import "server-only";

import { after } from "next/server";
import { sendErrorAlertEmail } from "./mail";

const SECRET = /(?:sk|rk)_(?:live|test)_[\w*]*|whsec_[\w*]*/gi;
const ATTACHMENT = /data:[^;]{0,80};base64,[A-Za-z0-9+/=\s]{8,}/gi;

/** Drops photos, voice data, secrets, and long quoted text before anything is logged or alerted. */
export function redact(value: string) {
  return value.replace(ATTACHMENT, "[attachment]").replace(SECRET, "[secret]").replace(/"[^"]{80,}"/g, '"[omitted]"').slice(0, 180);
}

export function safeError(scope: string, error: unknown) {
  const info = typeof error === "object" && error !== null ? error as { code?: unknown; status?: unknown } : {};
  const status = typeof info.status === "number" && Number.isInteger(info.status) ? info.status : "";
  const code = typeof info.code === "string" && /^[a-z0-9_]{1,48}$/i.test(info.code) ? info.code : "";
  // Error messages can echo prompts, account details or vendor secrets. Only send structured codes.
  const line = ["Error", status, code].filter(Boolean).join(" ");
  console.error(`[${scope}]`, line);
  const hook = process.env.ERROR_ALERT_WEBHOOK;
  const email = Boolean(process.env.ERROR_ALERT_EMAIL);
  if (!email && !hook?.startsWith("https://")) return;
  after(async () => {
    const tasks = [];
    if (email) tasks.push(sendErrorAlertEmail(scope, line));
    if (hook?.startsWith("https://")) {
      tasks.push(fetch(hook, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scope, line }),
        signal: AbortSignal.timeout(4_000),
      }).then((response) => { if (!response.ok) throw new Error("Alert delivery failed"); }));
    }
    if ((await Promise.allSettled(tasks)).some((result) => result.status === "rejected")) {
      console.error("[alerts] delivery failed", scope);
    }
  });
}
