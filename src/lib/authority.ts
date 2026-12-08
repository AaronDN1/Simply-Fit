import { LEGAL_DOCS, type AcceptedLegal, type LegalDoc } from "./legal";
import type { AccountAccess, BillingState, Settings } from "./types";

const PLANS: AccountAccess["plan"][] = ["none", "free", "paid", "unlimited", "granted"];
const STATUSES: BillingState["status"][] = ["none", "active", "trialing", "past_due", "canceled", "unpaid", "incomplete"];

/** Row from public.billing_accounts. The signed-in role can read it and cannot write it. */
export interface BillingAccountRecord {
  userId: string;
  plan: AccountAccess["plan"];
  disabledAt: string | null;
  customerId: string | null;
  subscriptionId: string | null;
  status: BillingState["status"];
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  disputed: boolean;
  refunded: boolean;
  fraudWarning: boolean;
  stripeLivemode: boolean | null;
  deletionState: "closing_billing" | "billing_closed" | null;
}

export interface StoredConsent {
  acceptedAt: string;
  version: string;
  /** Latest accepted version of each document, from consent_history. */
  documents: AcceptedLegal;
}

export interface ConsentHistoryRow {
  document?: unknown;
  version?: unknown;
  accepted_at?: unknown;
}

function asPlan(value: unknown): AccountAccess["plan"] {
  return PLANS.includes(value as AccountAccess["plan"]) ? (value as AccountAccess["plan"]) : "none";
}

function asStatus(value: unknown): BillingState["status"] {
  return STATUSES.includes(value as BillingState["status"]) ? (value as BillingState["status"]) : "none";
}

function asText(value: unknown) {
  return typeof value === "string" && value.trim() ? value : null;
}

function asLivemode(value: unknown): boolean | null {
  if (value === true) return true;
  if (value === false) return false;
  return null;
}

export function mapBillingAccount(row: Record<string, unknown> | null | undefined): BillingAccountRecord | null {
  if (!row || row.user_id == null) return null;
  return {
    userId: String(row.user_id),
    plan: asPlan(row.plan),
    disabledAt: asText(row.disabled_at),
    customerId: asText(row.stripe_customer_id),
    subscriptionId: asText(row.stripe_subscription_id),
    status: asStatus(row.status),
    currentPeriodEnd: asText(row.current_period_end),
    cancelAtPeriodEnd: Boolean(row.cancel_at_period_end),
    disputed: Boolean(row.disputed),
    refunded: Boolean(row.refunded),
    fraudWarning: Boolean(row.fraud_warning),
    stripeLivemode: asLivemode(row.stripe_livemode),
    deletionState: row.deletion_state === "closing_billing" || row.deletion_state === "billing_closed" ? row.deletion_state : null,
  };
}

export function mapConsent(
  row: { accepted_at?: unknown; version?: unknown } | null | undefined,
  history?: ConsentHistoryRow[] | null
): StoredConsent | null {
  const documents: AcceptedLegal = {};
  const seen: Partial<Record<LegalDoc, number>> = {};
  let latestAt: string | null = null;
  for (const h of history ?? []) {
    if (typeof h.document !== "string" || !LEGAL_DOCS.includes(h.document as LegalDoc)) continue;
    if (typeof h.version !== "string" || !h.version || typeof h.accepted_at !== "string") continue;
    const at = Date.parse(h.accepted_at);
    if (!Number.isFinite(at)) continue;
    const doc = h.document as LegalDoc;
    const prior = seen[doc];
    if (prior === undefined || at >= prior) {
      seen[doc] = at;
      documents[doc] = h.version;
    }
    if (!latestAt || at > Date.parse(latestAt)) latestAt = h.accepted_at;
  }
  const rowAcceptedAt = row && typeof row.accepted_at === "string" ? row.accepted_at : null;
  const rowVersion = row && typeof row.version === "string" && row.version ? row.version : null;
  const rowOk = rowAcceptedAt !== null && rowVersion !== null;
  if (!rowOk && !latestAt) return null;
  return {
    acceptedAt: rowOk ? rowAcceptedAt : (latestAt as string),
    version: rowOk ? rowVersion : "",
    documents,
  };
}

export function billingState(account: BillingAccountRecord | null): BillingState {
  return {
    customerId: account?.customerId ?? null,
    subscriptionId: account?.subscriptionId ?? null,
    status: account?.status ?? "none",
    currentPeriodEnd: account?.currentPeriodEnd ?? null,
    cancelAtPeriodEnd: Boolean(account?.cancelAtPeriodEnd),
    disputed: Boolean(account?.disputed),
    refunded: Boolean(account?.refunded),
    fraudWarning: Boolean(account?.fraudWarning),
  };
}

/** Plan, billing, and legal acceptance shown in the app come from server tables, never from saved settings. */
export function overlayAuthority(settings: Settings, account: BillingAccountRecord | null, consent: StoredConsent | null): Settings {
  return {
    ...settings,
    access: { plan: account?.plan ?? "none", disabledAt: account?.disabledAt ?? null },
    billing: billingState(account),
    legal: consent ?? { acceptedAt: null, version: null, documents: {} },
  };
}

/** Drops keys the database trigger also removes. Local demo settings keep them. */
export function settingsForStorage(settings: Settings): Record<string, unknown> {
  const { access: _access, billing: _billing, legal: _legal, ...rest } = settings;
  return rest;
}
