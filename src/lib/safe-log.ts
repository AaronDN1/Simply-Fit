import "server-only";

import { sendErrorAlertEmail } from "./mail";

const SECRET = /(?:sk|rk)_(?:live|test)_[\w*]*|whsec_[\w*]*/gi;
const ATTACHMENT = /data:[^;]{0,80};base64,[A-Za-z0-9+/=\s]{8,}/gi;

/** Drops photos, voice data, secrets, and long quoted text before anything is logged or alerted. */
export function redact(value: string) {
  return value.replace(ATTACHMENT, "[attachment]").replace(SECRET, "[secret]").replace(/"[^"]{80,}"/g, '"[omitted]"').slice(0, 180);
}

export function safeError(scope: string, error: unknown) {
  const name = error instanceof Error ? error.name : "Error";
  const status = typeof error === "object" && error && "status" in error ? String((error as { status?: unknown }).status ?? "") : "";
  const raw = error instanceof Error ? error.message : "";
  const message = raw.length > 180 || /data:|base64|sk_|rk_|whsec_/i.test(raw) ? "" : redact(raw);
  const line = [name, status, message].filter(Boolean).join(" ").slice(0, 200);
  console.error(`[${scope}]`, line);
  void sendErrorAlertEmail(scope, line).catch(() => undefined);
  const hook = process.env.ERROR_ALERT_WEBHOOK;
  if (hook?.startsWith("https://")) {
    void fetch(hook, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ scope, line }),
    }).catch(() => undefined);
  }
}
