import "server-only";
import Stripe from "stripe";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { readBillingAccount, rememberCustomer as rememberBillingCustomer, saveBillingAccount } from "@/lib/billing-store";
import { PAID_PRICE_CENTS, PLAN_LOOKUP, UNLIMITED_PRICE_CENTS, type PaidPlan } from "@/lib/billing";
import { runBillingCustomerWork } from "@/lib/billing-customer-queue";
import { catalogPriceMatches, StripeCatalogError, type CatalogSpec } from "@/lib/stripe-catalog";
import { subscriptionIdsToCancel } from "@/lib/account-delete";
import { duplicateLiveSubscriptionIds, stripeLivemodeFromKey, subscriptionToKeep } from "@/lib/billing-safety";
import { safeError } from "@/lib/safe-log";
import { stripeCustomerAttachable } from "@/lib/plan-limits";
import { preferredOrigin } from "@/lib/site-url";
import type { AccountAccess, BillingState } from "@/lib/types";

let stripe: Stripe | null = null;
let stripeKeyUsed = "";

function stripeSecret() {
  const raw = process.env.STRIPE_SECRET_KEY ?? "";
  const compact = raw.replace(/[^A-Za-z0-9_]/g, "");
  const match = compact.match(/(?:sk|rk)_(?:test|live)_[A-Za-z0-9]{20,}/);
  return match?.[0] ?? "";
}

export function getStripe() {
  const key = stripeSecret();
  if (!key) return null;
  if (!stripe || stripeKeyUsed !== key) {
    stripe = new Stripe(key);
    stripeKeyUsed = key;
  }
  return stripe;
}

export function currentStripeLivemode() {
  return stripeLivemodeFromKey(stripeSecret());
}

export function publicOrigin(requestUrl: string) {
  return preferredOrigin(new URL(requestUrl).origin, process.env.NEXT_PUBLIC_SITE_URL);
}

export function billingFailure(error: unknown) {
  if (error instanceof StripeCatalogError) return error.message;
  const record = typeof error === "object" && error !== null ? (error as { type?: string; code?: string; message?: string }) : {};
  safeError("billing", record.code ? { code: record.code, status: 502 } : error);
  const raw = record.message || (error instanceof Error ? error.message : "");
  if (record.type === "StripeAuthenticationError" || /api key/i.test(raw) || /(?:sk|rk)_(?:live|test)_|\*{6,}|whsec_/i.test(raw)) {
    return "Billing couldn't reach Stripe. Try again in a moment.";
  }
  const scrubbed = raw
    .replace(/(?:sk|rk)_(?:live|test)_[\w*]*/gi, "")
    .replace(/whsec_[\w*]*/gi, "")
    .replace(/\*+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return scrubbed.slice(0, 180) || "Couldn't open billing.";
}

function integrationIdentifier(seed: string) {
  const alphabet = "abcdefghijklmnopqrstuvwxyz";
  let hash = 0;
  for (const char of seed) hash = (hash * 33 + char.charCodeAt(0)) >>> 0;
  let suffix = "";
  for (let i = 0; i < 8; i++) {
    suffix += alphabet[hash % 26];
    hash = Math.floor(hash / 26) || (hash * 17 + 11) >>> 0;
  }
  return `simplyfit_checkout_${suffix}`;
}

async function listAllSubscriptions(client: Stripe, customerId: string) {
  const all: Stripe.Subscription[] = [];
  let startingAfter: string | undefined;
  for (let pageNumber = 0; pageNumber < 20; pageNumber++) {
    const page = await client.subscriptions.list({
      customer: customerId,
      status: "all",
      limit: 100,
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    });
    all.push(...page.data);
    if (!page.has_more || page.data.length === 0) break;
    startingAfter = page.data[page.data.length - 1]?.id;
    if (!startingAfter) break;
  }
  return all;
}

function liveSubscription(subscription: { status: string }) {
  return subscription.status === "active" || subscription.status === "trialing" || subscription.status === "past_due";
}

async function ensurePrice(client: Stripe, spec: CatalogSpec) {
  const existing = await client.prices.list({ lookup_keys: [spec.lookupKey], active: true, limit: 1 });
  const found = existing.data[0];
  if (found?.product && typeof found.product === "string") {
    if (!catalogPriceMatches(found, spec)) {
      throw new StripeCatalogError(
        `Stripe price "${spec.lookupKey}" exists but is not $${spec.unitAmount / 100}/month USD. Fix it in the Dashboard or create the correct price before checkout.`,
      );
    }
    return { priceId: found.id, productId: found.product };
  }
  const live = currentStripeLivemode();
  if (live) {
    throw new StripeCatalogError(
      `Live mode needs an existing Stripe price with lookup key "${spec.lookupKey}" at $${spec.unitAmount / 100}/month USD. Create it in the Dashboard first; live checkout will not create products automatically.`,
    );
  }
  const product = await client.products.create({ name: spec.name });
  const price = await client.prices.create({
    product: product.id,
    unit_amount: spec.unitAmount,
    currency: spec.currency,
    recurring: { interval: spec.interval },
    lookup_key: spec.lookupKey,
  });
  return { priceId: price.id, productId: product.id };
}

export async function ensureCatalog(client: Stripe) {
  const paid = await ensurePrice(client, {
    lookupKey: PLAN_LOOKUP.paid,
    name: "Simply Fit Paid",
    unitAmount: PAID_PRICE_CENTS,
    currency: "usd",
    interval: "month",
  });
  const unlimited = await ensurePrice(client, {
    lookupKey: PLAN_LOOKUP.unlimited,
    name: "Simply Fit Unlimited",
    unitAmount: UNLIMITED_PRICE_CENTS,
    currency: "usd",
    interval: "month",
  });
  return { paid, unlimited };
}

async function portalConfiguration(client: Stripe, catalog: Awaited<ReturnType<typeof ensureCatalog>>) {
  const configs = await client.billingPortal.configurations.list({ limit: 20, active: true });
  const current = configs.data.find((config) => config.metadata?.simplyfit === "portal");
  const features: Stripe.BillingPortal.ConfigurationCreateParams.Features = {
    invoice_history: { enabled: true },
    payment_method_update: { enabled: true },
    subscription_cancel: { enabled: true, mode: "at_period_end" },
    subscription_update: {
      enabled: true,
      default_allowed_updates: ["price"],
      proration_behavior: "create_prorations",
      products: [
        { product: catalog.paid.productId, prices: [catalog.paid.priceId] },
        { product: catalog.unlimited.productId, prices: [catalog.unlimited.priceId] },
      ],
    },
  };
  if (current) {
    await client.billingPortal.configurations.update(current.id, { features });
    return current.id;
  }
  const created = await client.billingPortal.configurations.create({
    metadata: { simplyfit: "portal" },
    business_profile: { headline: "Manage your Simply Fit subscription" },
    features,
  });
  return created.id;
}

export async function createCheckout(opts: {
  customerId: string;
  plan: PaidPlan;
  successUrl: string;
  cancelUrl: string;
  userId: string;
  idempotencyKey: string;
}) {
  const client = getStripe();
  if (!client) return null;
  const catalog = await ensureCatalog(client);
  const price = opts.plan === "paid" ? catalog.paid.priceId : catalog.unlimited.priceId;
  const open = await client.checkout.sessions.list({ customer: opts.customerId, status: "open", limit: 20 });
  const reusable = open.data.find((session) => session.mode === "subscription" && session.metadata?.plan === opts.plan && session.url);
  for (const session of open.data) {
    if (session.mode === "subscription" && session.id !== reusable?.id) await client.checkout.sessions.expire(session.id);
  }
  if (reusable?.url) return reusable.url;
  const session = await client.checkout.sessions.create(
    {
      mode: "subscription",
      customer: opts.customerId,
      client_reference_id: opts.userId,
      line_items: [{ price, quantity: 1 }],
      success_url: opts.successUrl,
      cancel_url: opts.cancelUrl,
      metadata: { user_id: opts.userId, plan: opts.plan },
      integration_identifier: integrationIdentifier(opts.idempotencyKey),
      allow_promotion_codes: true,
      // This account has Managed Payments on by default, which requires a product tax code.
      // Leave it off until there's a tax registration. Simply Fit remains the merchant.
      managed_payments: { enabled: false },
    },
    { idempotencyKey: opts.idempotencyKey },
  );
  return session.url;
}

export async function findOrCreateCustomer(opts: { userId: string; email?: string | null; name?: string | null; idempotencyKey: string }) {
  const client = getStripe();
  const admin = getSupabaseAdmin();
  const livemode = currentStripeLivemode();
  if (!client || !admin || livemode == null) throw new Error("Payments aren't configured yet.");
  const email = opts.email?.trim() || "";
  if (email) {
    const listed = await client.customers.list({ email, limit: 10 });
    const mine = listed.data.find((customer) => customer.metadata?.user_id === opts.userId);
    if (mine) {
      await rememberBillingCustomer(admin, opts.userId, mine.id);
      await saveBillingAccount(admin, opts.userId, { stripeLivemode: livemode });
      return mine.id;
    }
  }
  const customer = await client.customers.create(
    {
      ...(email ? { email } : {}),
      ...(opts.name?.trim() ? { name: opts.name.trim() } : {}),
      metadata: { user_id: opts.userId },
    },
    { idempotencyKey: opts.idempotencyKey },
  );
  await rememberBillingCustomer(admin, opts.userId, customer.id);
  await saveBillingAccount(admin, opts.userId, { stripeLivemode: livemode });
  return customer.id;
}

export async function createPlanPortal(opts: { customerId: string; plan: "free" | PaidPlan; returnUrl: string }) {
  const client = getStripe();
  if (!client) return null;
  const listed = await listAllSubscriptions(client, opts.customerId);
  const subscription = listed.find((item) => liveSubscription(item));
  if (opts.plan === "free") return createPortal(opts.customerId, opts.returnUrl, subscription?.id);
  const itemId = subscription?.items.data[0]?.id;
  if (!subscription || !itemId) return createPortal(opts.customerId, opts.returnUrl);
  const catalog = await ensureCatalog(client);
  const configuration = await portalConfiguration(client, catalog);
  const price = catalog[opts.plan].priceId;
  const session = await client.billingPortal.sessions.create({
    customer: opts.customerId,
    return_url: opts.returnUrl,
    configuration,
    flow_data: {
      type: "subscription_update_confirm",
      subscription_update_confirm: { subscription: subscription.id, items: [{ id: itemId, price, quantity: 1 }] },
      after_completion: { type: "redirect", redirect: { return_url: opts.returnUrl } },
    },
  });
  return session.url;
}

/**
 * The customer id must already come from billing_accounts.
 * A Stripe customer whose metadata names someone else is refused.
 * An unstamped customer is stamped with this user, because the table is the source of that id.
 */
export async function readCustomerOwnership(customerId: string, userId: string): Promise<"ok" | "missing" | "mismatch"> {
  const client = getStripe();
  if (!client) return "missing";
  try {
    const existing = await client.customers.retrieve(customerId);
    if (existing.deleted) return "missing";
    const owner = existing.metadata?.user_id;
    if (owner && owner !== userId) return "mismatch";
    return "ok";
  } catch (error) {
    const missing = typeof error === "object" && error !== null && "code" in error && error.code === "resource_missing";
    if (missing) return "missing";
    throw error;
  }
}

export async function assertOwnedCustomer(customerId: string, userId: string): Promise<"ok" | "missing" | "mismatch"> {
  const client = getStripe();
  if (!client) return "missing";
  try {
    const existing = await client.customers.retrieve(customerId);
    if (existing.deleted) return "missing";
    const owner = existing.metadata?.user_id;
    if (owner && owner !== userId) return "mismatch";
    if (!owner) {
      await client.customers.update(customerId, { metadata: { ...(existing.metadata ?? {}), user_id: userId } });
    }
    return "ok";
  } catch (error) {
    const missing = typeof error === "object" && error !== null && "code" in error && error.code === "resource_missing";
    if (missing) return "missing";
    throw error;
  }
}

export async function createPortal(customerId: string, returnUrl: string, cancelSubscriptionId?: string) {
  const client = getStripe();
  if (!client) return null;
  // The management portal must remain available even if a sales price is retired or invalid.
  const configs = await client.billingPortal.configurations.list({ limit: 100, active: true });
  const existing = configs.data.find((config) => config.metadata?.simplyfit === "account_management");
  const configuration = existing ?? await client.billingPortal.configurations.create({
    metadata: { simplyfit: "account_management" },
    features: {
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true },
      subscription_cancel: { enabled: true, mode: "at_period_end" },
    },
  }, { idempotencyKey: "simplyfit_account_management_v1" });
  const session = await client.billingPortal.sessions.create({
    customer: customerId,
    return_url: returnUrl,
    configuration: configuration.id,
    ...(cancelSubscriptionId ? {
      flow_data: {
        type: "subscription_cancel" as const,
        subscription_cancel: { subscription: cancelSubscriptionId },
        after_completion: { type: "redirect" as const, redirect: { return_url: returnUrl } },
      },
    } : {}),
  });
  return session.url;
}

function periodEnd(subscription: Stripe.Subscription) {
  const end = subscription.items.data[0]?.current_period_end;
  return end ? new Date(end * 1000).toISOString() : null;
}

function tierForLookup(lookup: string | null | undefined): PaidPlan | null {
  if (lookup === PLAN_LOOKUP.paid) return "paid";
  if (lookup === PLAN_LOOKUP.unlimited) return "unlimited";
  return null;
}

function tierForSubscription(subscription: Stripe.Subscription | null): "free" | PaidPlan {
  if (!subscription) return "free";
  const price = subscription.items.data[0]?.price;
  const tier = tierForLookup(price?.lookup_key);
  const live = subscription.status === "active" || subscription.status === "trialing" || subscription.status === "past_due";
  return live && tier ? tier : "free";
}

async function accountForCustomer(customerId: string) {
  const admin = getSupabaseAdmin();
  if (!admin) return null;
  const { data } = await admin.from("billing_accounts").select("*").eq("stripe_customer_id", customerId).maybeSingle();
  const mapped = data ? await readBillingAccount(admin, String((data as { user_id: string }).user_id)) : null;
  if (mapped) return mapped;
  const client = getStripe();
  if (!client) return null;
  const customer = await client.customers.retrieve(customerId);
  if (customer.deleted) return null;
  const userId = customer.metadata?.user_id;
  if (!userId) return null;
  try {
    const account = await readBillingAccount(admin, userId);
    if (account.customerId && account.customerId !== customerId) return null;
    return account;
  } catch {
    return null;
  }
}

export async function claimCustomerForUser(userId: string, email: string) {
  const client = getStripe();
  const admin = getSupabaseAdmin();
  if (!client || !admin || !email.trim()) return false;
  const current = await readBillingAccount(admin, userId);
  if (current.customerId) return false;
  const listed = await client.customers.list({ email: email.trim(), limit: 10 });
  const candidates = listed.data.filter((customer) => stripeCustomerAttachable(customer.metadata?.user_id, userId));
  let chosen: Stripe.Customer | null = null;
  for (const customer of candidates) {
    const subs = await listAllSubscriptions(client, customer.id);
    const live = subs.some((item) => liveSubscription(item));
    if (live) {
      chosen = customer;
      break;
    }
    if (subs.length) chosen ??= customer;
  }
  if (!chosen) return false;
  if (chosen.metadata?.user_id !== userId) {
    await client.customers.update(chosen.id, { metadata: { ...(chosen.metadata ?? {}), user_id: userId } });
  }
  try {
    await rememberBillingCustomer(admin, userId, chosen.id);
    const livemode = currentStripeLivemode();
    if (livemode != null) await saveBillingAccount(admin, userId, { stripeLivemode: livemode });
  } catch {
    return false;
  }
  await syncCustomerSubscription(chosen.id);
  return true;
}

export async function syncCustomerSubscription(
  customerId: string,
  patch: Partial<BillingState> = {},
  eventLivemode?: boolean,
): Promise<"updated" | "unmatched"> {
  return runBillingCustomerWork(customerId, async () => {
    const admin = getSupabaseAdmin();
    if (!admin) return "unmatched";
    const args = { p_customer: customerId, p_token: crypto.randomUUID() };
    const claimed = await admin.rpc("claim_billing_sync", args);
    if (claimed.error || claimed.data !== true) throw new Error("Billing sync is busy or unavailable. Retry shortly.");
    try {
      return await syncCustomerSubscriptionInner(customerId, patch, eventLivemode);
    } finally {
      try {
        const release = await admin.rpc("release_billing_sync", args);
        if (release.error) safeError("billing sync lease", release.error);
      } catch (error) {
        safeError("billing sync lease", error);
      }
    }
  });
}

async function syncCustomerSubscriptionInner(
  customerId: string,
  patch: Partial<BillingState> = {},
  eventLivemode?: boolean,
): Promise<"updated" | "unmatched"> {
  const client = getStripe();
  const admin = getSupabaseAdmin();
  const mode = currentStripeLivemode();
  if (!client || !admin || mode == null) return "unmatched";
  if (eventLivemode != null && eventLivemode !== mode) return "unmatched";
  const account = await accountForCustomer(customerId);
  if (!account) return "unmatched";
  if (account.stripeLivemode != null && account.stripeLivemode !== mode) return "unmatched";
  const listed = await listAllSubscriptions(client, customerId);
  const brief = listed.map((item) => ({ id: item.id, status: item.status, created: item.created }));
  for (const id of duplicateLiveSubscriptionIds(brief, account.subscriptionId)) {
    await client.subscriptions.cancel(id);
  }
  const keepId = subscriptionToKeep(brief, account.subscriptionId);
  const subscription =
    (keepId ? listed.find((item) => item.id === keepId) : null) ??
    listed.find((item) => item.status !== "canceled" && item.status !== "incomplete_expired") ??
    listed[0] ??
    null;
  const tier = tierForSubscription(subscription);
  const nextPlan: AccountAccess["plan"] = account.plan === "granted" ? "granted" : tier;
  const status = (subscription?.status ?? "none") as BillingState["status"];
  await saveBillingAccount(admin, account.userId, {
    plan: nextPlan,
    customerId,
    subscriptionId: subscription?.id ?? null,
    status: ["active", "trialing", "past_due", "canceled", "unpaid", "incomplete"].includes(status) ? status : "none",
    currentPeriodEnd: subscription ? periodEnd(subscription) : null,
    cancelAtPeriodEnd: Boolean(subscription?.cancel_at_period_end),
    disputed: patch.disputed ?? account.disputed,
    refunded: patch.refunded ?? account.refunded,
    fraudWarning: patch.fraudWarning ?? account.fraudWarning,
    stripeLivemode: mode,
  });
  return "updated";
}

export async function hasLiveSubscription(customerId: string) {
  const client = getStripe();
  if (!client) return false;
  const listed = await listAllSubscriptions(client, customerId);
  return listed.some((item) => liveSubscription(item));
}

export async function cancelAllSubscriptions(customerId: string) {
  const client = getStripe();
  if (!client) throw new Error("Stripe isn't configured.");
  const listed = await listAllSubscriptions(client, customerId);
  const ids = subscriptionIdsToCancel(listed);
  for (const id of ids) await client.subscriptions.cancel(id);
  return ids.length;
}

/** Previously opened Checkout URLs must stop working before subscriptions are canceled. */
export async function closeCustomerCheckout(customerId: string) {
  const client = getStripe();
  if (!client) throw new Error("Stripe isn't configured.");
  const open = await client.checkout.sessions.list({ customer: customerId, status: "open", limit: 100 });
  if (open.has_more) throw new Error("Too many open Checkout sessions to close safely.");
  for (const session of open.data) {
    if (session.mode !== "subscription") continue;
    try {
      await client.checkout.sessions.expire(session.id);
    } catch (error) {
      // A session that completed concurrently will be picked up by the subsequent subscription lookup.
      const current = await client.checkout.sessions.retrieve(session.id);
      if (current.status !== "expired" && current.status !== "complete") throw error;
    }
  }
}

export async function cancelSubscriptionsForDisable(account: {
  userId: string;
  customerId: string | null;
  stripeLivemode: boolean | null;
} | null): Promise<"canceled" | "none"> {
  const customerId = account?.customerId ?? null;
  const mode = currentStripeLivemode();
  if (!customerId) return "none";
  if (mode == null) throw new Error("Stripe isn't configured, so the account was not disabled.");
  if (account?.stripeLivemode != null && account.stripeLivemode !== mode) {
    throw new Error("This subscription is in the other Stripe mode, so the account was not disabled.");
  }
  const ownership = await assertOwnedCustomer(customerId, account!.userId);
  if (ownership !== "ok") {
    throw new Error("The subscription could not be verified in this Stripe mode, so the account was not disabled.");
  }
  const canceled = await cancelAllSubscriptions(customerId);
  const admin = getSupabaseAdmin();
  if (admin && account && account.stripeLivemode == null) await saveBillingAccount(admin, account.userId, { stripeLivemode: mode });
  return canceled > 0 ? "canceled" : "none";
}

export async function describeCustomerBilling(customerId: string, userId: string) {
  const ownership = await readCustomerOwnership(customerId, userId);
  if (ownership !== "ok") return { ownership, liveCount: 0, tier: null as "free" | PaidPlan | null };
  const client = getStripe();
  if (!client) return { ownership: "missing" as const, liveCount: 0, tier: null };
  const listed = await listAllSubscriptions(client, customerId);
  const live = listed.filter((item) => liveSubscription(item));
  const keep = subscriptionToKeep(live.map((item) => ({ id: item.id, status: item.status, created: item.created })), null);
  const chosen = listed.find((item) => item.id === keep) ?? null;
  return { ownership, liveCount: live.length, tier: tierForSubscription(chosen) };
}

export async function rememberCustomer(userId: string, customerId: string) {
  const admin = getSupabaseAdmin();
  if (!admin) return;
  await rememberBillingCustomer(admin, userId, customerId);
}

export async function customerIdFromCharge(chargeId: string) {
  const client = getStripe();
  if (!client) return null;
  const charge = await client.charges.retrieve(chargeId);
  const customer = typeof charge.customer === "string" ? charge.customer : charge.customer?.id;
  return customer ?? null;
}
