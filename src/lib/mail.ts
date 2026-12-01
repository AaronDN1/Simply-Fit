import "server-only";
import { disabledAccountEmailCopy } from "./billing-safety";

export async function sendDisabledAccountEmail(to: string) {
  const key = process.env.RESEND_API_KEY?.trim() ?? "";
  const from = process.env.EMAIL_FROM?.trim() ?? "";
  if (!key || !from) throw new Error("Email isn't configured, so the account was not disabled.");
  const message = disabledAccountEmailCopy();
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to, subject: message.subject, text: message.text }),
  });
  if (!res.ok) throw new Error("The account email could not be sent, so the account was not disabled.");
}
