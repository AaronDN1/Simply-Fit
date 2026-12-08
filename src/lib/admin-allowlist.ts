import "server-only";
import { hasAdminFlag } from "./admin";

/**
 * Server-only. `ADMIN_EMAILS` is a comma-separated list of emails, for example `you@example.com`.
 * Unset or empty means nobody is an admin: the check fails closed.
 * Matching ignores case and surrounding spaces.
 */
export function adminAllowlist(raw: string | undefined = process.env.ADMIN_EMAILS): string[] {
  return (raw ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
}

/** True when the email is on the server-only list. Used to protect those accounts from being disabled. */
export function isAllowlistedAdminEmail(email: string | null | undefined, raw?: string): boolean {
  const normalized = email?.trim().toLowerCase();
  if (!normalized) return false;
  return adminAllowlist(raw).includes(normalized);
}

/** Full admin check for requests: the account carries the admin role and its email is on the server list. */
export function isServerAdmin(user: { email?: string | null; app_metadata?: Record<string, unknown> } | null | undefined): boolean {
  if (!user) return false;
  return hasAdminFlag(user.app_metadata) && isAllowlistedAdminEmail(user.email);
}
