import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LEGAL_VERSION } from "./legal";
import { mapBillingAccount, type BillingAccountRecord } from "./authority";
import type { AccountAccess, BillingState } from "./types";
import { getSupabaseAdmin } from "./supabase/server";

type Admin = NonNullable<ReturnType<typeof getSupabaseAdmin>>;

export type BillingPatch = {
  plan?: AccountAccess["plan"];
  disabledAt?: string | null;
  customerId?: string | null;
  subscriptionId?: string | null;
  status?: BillingState["status"];
  currentPeriodEnd?: string | null;
  cancelAtPeriodEnd?: boolean;
  disputed?: boolean;
  refunded?: boolean;
  fraudWarning?: boolean;
  stripeLivemode?: boolean | null;
};

function emptyAccount(userId: string): BillingAccountRecord {
  return {
    userId,
    plan: "none",
    disabledAt: null,
    customerId: null,
    subscriptionId: null,
    status: "none",
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    disputed: false,
    refunded: false,
    fraudWarning: false,
    stripeLivemode: null,
  };
}

export async function readBillingAccount(admin: SupabaseClient, userId: string): Promise<BillingAccountRecord> {
  const { data, error } = await admin.from("billing_accounts").select("*").eq("user_id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  const mapped = mapBillingAccount((data ?? null) as Record<string, unknown> | null);
  if (mapped) return mapped;
  const inserted = await admin.from("billing_accounts").insert({ user_id: userId }).select("*").maybeSingle();
  if (inserted.error) {
    const again = await admin.from("billing_accounts").select("*").eq("user_id", userId).maybeSingle();
    const raced = mapBillingAccount((again.data ?? null) as Record<string, unknown> | null);
    if (raced) return raced;
    throw new Error(inserted.error.message);
  }
  return mapBillingAccount(inserted.data as Record<string, unknown>) ?? emptyAccount(userId);
}

export async function saveBillingAccount(admin: Admin, userId: string, patch: BillingPatch) {
  const row: Record<string, unknown> = { user_id: userId, updated_at: new Date().toISOString() };
  if (patch.plan !== undefined) row.plan = patch.plan;
  if (patch.disabledAt !== undefined) row.disabled_at = patch.disabledAt;
  if (patch.customerId !== undefined) row.stripe_customer_id = patch.customerId;
  if (patch.subscriptionId !== undefined) row.stripe_subscription_id = patch.subscriptionId;
  if (patch.status !== undefined) row.status = patch.status;
  if (patch.currentPeriodEnd !== undefined) row.current_period_end = patch.currentPeriodEnd;
  if (patch.cancelAtPeriodEnd !== undefined) row.cancel_at_period_end = patch.cancelAtPeriodEnd;
  if (patch.disputed !== undefined) row.disputed = patch.disputed;
  if (patch.refunded !== undefined) row.refunded = patch.refunded;
  if (patch.fraudWarning !== undefined) row.fraud_warning = patch.fraudWarning;
  if (patch.stripeLivemode !== undefined) row.stripe_livemode = patch.stripeLivemode;
  const { error } = await admin.from("billing_accounts").upsert(row, { onConflict: "user_id" });
  if (error) throw new Error(error.message);
}

/** Attaches a Stripe customer only when no other account already owns that id. */
export async function rememberCustomer(admin: Admin, userId: string, customerId: string) {
  const { data, error } = await admin.from("billing_accounts").select("user_id").eq("stripe_customer_id", customerId).maybeSingle();
  if (error) throw new Error(error.message);
  const owner = data as { user_id?: string } | null;
  if (owner?.user_id && owner.user_id !== userId) throw new Error("That billing customer is already on another account.");
  await saveBillingAccount(admin, userId, { customerId });
}

export function missingBillingMigration(error: unknown) {
  const message = error instanceof Error ? error.message : typeof error === "object" && error && "message" in error ? String((error as { message?: unknown }).message ?? "") : "";
  return /claim_billing_checkout|release_billing_checkout|stripe_livemode|stripe_events_status|schema cache|PGRST202/i.test(message);
}

/** One checkout at a time. A claim older than two minutes can be taken over. */
export async function claimCheckout(admin: Admin, userId: string, token: string) {
  const { data, error } = await admin.rpc("claim_billing_checkout", { p_user: userId, p_token: token });
  if (error) throw new Error(error.message);
  return data === true;
}

export async function releaseCheckout(admin: Admin, userId: string, token: string) {
  const { error } = await admin.rpc("release_billing_checkout", { p_user: userId, p_token: token });
  if (error) throw new Error(error.message);
}

export async function recordConsent(admin: Admin, userId: string) {
  const now = new Date().toISOString();
  const { error } = await admin.from("account_consents").upsert(
    { user_id: userId, accepted_at: now, version: LEGAL_VERSION, updated_at: now },
    { onConflict: "user_id" }
  );
  if (error) throw new Error(error.message);
}

export type UsageItem = { bucket: string; period: string; amount: number; limit: number };

/** True when every counter fits. A cap consumes nothing. A missing migration fails closed. */
export async function consumePlanUsage(admin: Admin, userId: string, items: UsageItem[]): Promise<"ok" | "limited" | "unconfigured"> {
  const { data, error } = await admin.rpc("consume_plan_usage", { p_user: userId, p_items: items });
  if (error || typeof data !== "boolean") {
    console.error("plan usage", error?.code ?? "empty");
    return "unconfigured";
  }
  return data ? "ok" : "limited";
}

export async function serverEntitlements(admin: Admin, userId: string) {
  const [billing, consent] = await Promise.all([
    admin.from("billing_accounts").select("disabled_at").eq("user_id", userId).maybeSingle(),
    admin.from("account_consents").select("version").eq("user_id", userId).maybeSingle(),
  ]);
  if (billing.error) throw new Error(billing.error.message);
  if (consent.error) throw new Error(consent.error.message);
  const billingRow = billing.data as { disabled_at?: string | null } | null;
  const consentRow = consent.data as { version?: string | null } | null;
  return {
    disabled: Boolean(billingRow?.disabled_at),
    legalVersion: typeof consentRow?.version === "string" ? consentRow.version : null,
  };
}
