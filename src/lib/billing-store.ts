import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LEGAL_DOCS, legalStatus, REQUIRED_LEGAL, type AcceptedLegal, type LegalDoc } from "./legal";
import { safeError } from "./safe-log";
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
  deletionState?: BillingAccountRecord["deletionState"];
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
    deletionState: null,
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
  if (patch.deletionState !== undefined) row.deletion_state = patch.deletionState;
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

/**
 * Records acceptance of specific documents at specific versions. History is append-only; the one-row
 * account_consents table is kept in step for the admin view and the data export.
 */
export async function recordConsent(
  admin: Admin,
  userId: string,
  docs: Partial<Record<LegalDoc, string>> = currentRequiredDocs(),
  source: "gate" | "signup" | "oauth" = "gate",
  at?: string
) {
  const now = at ?? new Date().toISOString();
  const rows = LEGAL_DOCS.flatMap((document) => {
    const version = docs[document];
    return version ? [{ user_id: userId, document, version, accepted_at: now, source }] : [];
  });
  if (!rows.length) return;
  const history = await admin.from("consent_history").insert(rows);
  if (history.error) throw new Error(history.error.message);
  if (docs.terms) {
    const { error } = await admin.from("account_consents").upsert(
      { user_id: userId, accepted_at: now, version: docs.terms, updated_at: now },
      { onConflict: "user_id" }
    );
    if (error) throw new Error(error.message);
  }
}

/** Every document the server currently requires, at its required version. */
export function currentRequiredDocs(): Partial<Record<LegalDoc, string>> {
  const docs: Partial<Record<LegalDoc, string>> = {};
  for (const doc of LEGAL_DOCS) {
    const version = REQUIRED_LEGAL[doc];
    if (version) docs[doc] = version;
  }
  return docs;
}

/** Latest accepted version of each document. */
export async function readAcceptedLegal(admin: Admin, userId: string): Promise<AcceptedLegal> {
  const { data, error } = await admin
    .from("consent_history")
    .select("document, version, accepted_at")
    .eq("user_id", userId)
    .order("accepted_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);
  const accepted: AcceptedLegal = {};
  for (const row of (data ?? []) as { document: string; version: string }[]) {
    const doc = row.document as LegalDoc;
    if (LEGAL_DOCS.includes(doc) && !accepted[doc]) accepted[doc] = row.version;
  }
  return accepted;
}

export type UsageItem = { bucket: string; period: string; amount: number; limit: number };

/** True when every counter fits. A cap consumes nothing. A missing migration fails closed. */
export async function consumePlanUsage(admin: Admin, userId: string, items: UsageItem[]): Promise<"ok" | "limited" | "unconfigured"> {
  const { data, error } = await admin.rpc("consume_plan_usage", { p_user: userId, p_items: items });
  if (error || typeof data !== "boolean") {
    safeError("plan usage", error ?? new Error("empty"));
    return "unconfigured";
  }
  return data ? "ok" : "limited";
}

/** Gives back usage that was spent on a request which then failed at the provider. Never goes below zero. */
export async function refundPlanUsage(admin: Admin, userId: string, items: UsageItem[]) {
  const { error } = await admin.rpc("refund_plan_usage", { p_user: userId, p_items: items });
  if (error) throw new Error(error.message);
}

export async function serverEntitlements(admin: Admin, userId: string) {
  const [billing, accepted] = await Promise.all([
    admin.from("billing_accounts").select("disabled_at").eq("user_id", userId).maybeSingle(),
    readAcceptedLegal(admin, userId),
  ]);
  if (billing.error) throw new Error(billing.error.message);
  const billingRow = billing.data as { disabled_at?: string | null } | null;
  return {
    disabled: Boolean(billingRow?.disabled_at),
    legal: legalStatus(REQUIRED_LEGAL, accepted),
  };
}
