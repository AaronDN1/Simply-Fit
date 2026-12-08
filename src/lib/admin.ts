import type { AccountAccess, Settings } from "./types";

/**
 * Admin access has two parts, and the server requires both:
 *  - `app_metadata.role === "admin"`, set only with the service key. Users cannot change it.
 *  - The email is listed in the server-only `ADMIN_EMAILS` environment variable (see `admin-allowlist.ts`).
 *
 * The browser only sees the first part, so the admin email list never ships to the browser.
 * The browser check decides what to show. The server check decides what is allowed.
 */
export const ADMIN_ROLE = "admin";

export function hasAdminFlag(appMetadata: Record<string, unknown> | null | undefined) {
  return appMetadata?.role === ADMIN_ROLE;
}

const ACCESS_PLANS = ["none", "free", "paid", "unlimited", "granted"] as const;

export function readAccess(settings: Pick<Settings, "access"> | null | undefined): AccountAccess {
  const plan = settings?.access?.plan;
  return {
    disabledAt: settings?.access?.disabledAt || null,
    plan: ACCESS_PLANS.includes(plan as (typeof ACCESS_PLANS)[number]) ? (plan as AccountAccess["plan"]) : "none",
  };
}

export interface AdminUserSummary {
  id: string;
  email: string;
  /** True for accounts on the server's admin list. Those stay active. */
  protectedAccount: boolean;
  name: string;
  createdAt: string | null;
  onboardedAt: string | null;
  disabledAt: string | null;
  planAccess: AccountAccess["plan"];
  goal: string | null;
  calorieTarget: number | null;
}

export interface AdminUserDetail extends AdminUserSummary {
  age: number | null;
  units: string;
  proteinG: number | null;
  liftingDays: number | null;
  warning?: string;
}

export interface AdminDirectory {
  users: AdminUserSummary[];
  total: number;
  onboarded: number;
  disabled: number;
  planGranted: number;
  hasMore: boolean;
}
