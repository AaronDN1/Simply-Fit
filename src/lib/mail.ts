import "server-only";
import { disabledAccountEmailCopy } from "./billing-safety";

export async function sendDisabledAccountEmail(to: string) {
  const key = process.env.RESEND_API_KEY?.trim() ?? "";
  const from = process.env.EMAIL_FROM?.trim() ?? "";
  if (!key || !from) throw new Error("Account notification email is not configured.");
  const message = disabledAccountEmailCopy();
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to, subject: message.subject, text: message.text }),
    signal: AbortSignal.timeout(5_000),
  });
  if (!res.ok) throw new Error("The account notification could not be sent.");
}

/** Optional ops alert. Uses the same Resend sender as billing mail. */
export async function sendErrorAlertEmail(scope: string, line: string) {
  const to = process.env.ERROR_ALERT_EMAIL?.trim() ?? "";
  const key = process.env.RESEND_API_KEY?.trim() ?? "";
  const from = process.env.EMAIL_FROM?.trim() ?? "";
  if (!to) return;
  if (!key || !from) throw new Error("Error alert sender is missing");
  const subject = `Simply Fit alert: ${scope}`.slice(0, 120);
  const text = `Something failed on the server.\n\nWhere: ${scope}\nDetail: ${line}\n\nThis is an automated message. Check Vercel logs and Admin → Show webhook issues if billing-related.`;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to, subject, text }),
    signal: AbortSignal.timeout(4_000),
  });
  if (!res.ok) throw new Error("Error alert email failed");
}
