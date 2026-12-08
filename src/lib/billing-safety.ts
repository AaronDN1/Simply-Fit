import { accountTier } from "./billing";
import { SUPPORT_EMAIL } from "./legal";
import type { AccountAccess } from "./types";

const LIVE = new Set(["active", "trialing", "past_due"]);

export type CustomerOwnership = "ok" | "missing" | "mismatch" | "unchecked";

export function stripeLivemodeFromKey(key: string): boolean | null {
  if (/(?:^|[^a-z])(?:sk|rk)_live_/i.test(key)) return true;
  if (/(?:^|[^a-z])(?:sk|rk)_test_/i.test(key)) return false;
  return null;
}

export function webhookShouldProcess(status: "absent" | "pending" | "completed") {
  return status !== "completed";
}

/** True when the event belongs to the other Stripe mode (test vs live). Acknowledge with 200 so Stripe does not retry. */
export function shouldIgnoreStripeWebhook(eventLivemode: boolean, keyLivemode: boolean | null) {
  return keyLivemode == null || eventLivemode !== keyLivemode;
}

export function subscriptionToKeep(
  subscriptions: { id: string; status: string; created: number }[],
  preferredId: string | null,
) {
  const live = subscriptions.filter((item) => LIVE.has(item.status));
  if (!live.length) return null;
  const preferred = preferredId ? live.find((item) => item.id === preferredId) : undefined;
  if (preferred) return preferred.id;
  return [...live].sort((a, b) => b.created - a.created)[0]?.id ?? null;
}

export function duplicateLiveSubscriptionIds(
  subscriptions: { id: string; status: string; created: number }[],
  preferredId: string | null,
) {
  const keep = subscriptionToKeep(subscriptions, preferredId);
  if (!keep) return [];
  return subscriptions.filter((item) => LIVE.has(item.status) && item.id !== keep).map((item) => item.id);
}

export type CheckoutDecision =
  | { action: "stop"; status: 400 | 403 | 409; error: string }
  | { action: "portal"; customerId: string }
  | { action: "checkout"; customerId: string | null }
  | { action: "free" };

const RECONCILE = "This account is billed in the other Stripe mode. Reconcile it before opening checkout.";
const UNVERIFIED = "The saved billing customer isn't in this Stripe mode. Reconcile it before opening checkout.";

/** Same-plan and customer reuse only count after the current Stripe mode has actually seen the customer. */
export function checkoutBillingDecision(input: {
  requested: "free" | "paid" | "unlimited";
  accountPlan: AccountAccess["plan"];
  customerId: string | null;
  storedLivemode: boolean | null;
  currentLivemode: boolean;
  ownership: CustomerOwnership;
  hasLiveSubscription: boolean;
}): CheckoutDecision {
  if (input.accountPlan === "granted") {
    return { action: "stop", status: 400, error: "This account already includes Unlimited." };
  }
  if (input.customerId && input.storedLivemode != null && input.storedLivemode !== input.currentLivemode) {
    return { action: "stop", status: 409, error: RECONCILE };
  }
  if (input.customerId && input.ownership === "mismatch") {
    return { action: "stop", status: 403, error: "Billing for this account doesn't match Stripe." };
  }
  if (input.customerId && input.ownership !== "ok") {
    return { action: "stop", status: 409, error: UNVERIFIED };
  }
  const customerId = input.ownership === "ok" ? input.customerId : null;
  const modeKnown = input.storedLivemode == null || input.storedLivemode === input.currentLivemode;
  if (input.hasLiveSubscription && customerId && modeKnown && accountTier(input.accountPlan) === input.requested) {
    return { action: "stop", status: 409, error: "That's already your plan." };
  }
  if (input.hasLiveSubscription && customerId) return { action: "portal", customerId };
  if (input.requested === "free") return { action: "free" };
  return { action: "checkout", customerId };
}

export type DisableBillingDecision = { action: "skip" } | { action: "cancel" } | { action: "refuse"; error: string };

export function disableBillingDecision(input: {
  customerId: string | null;
  storedLivemode: boolean | null;
  currentLivemode: boolean | null;
  ownership: CustomerOwnership | "wrong_mode";
}): DisableBillingDecision {
  if (!input.customerId) return { action: "skip" };
  if (input.currentLivemode == null) {
    return { action: "refuse", error: "Stripe isn't configured, so the account was not disabled." };
  }
  if (input.ownership === "wrong_mode" || (input.storedLivemode != null && input.storedLivemode !== input.currentLivemode)) {
    return { action: "refuse", error: "This subscription is in the other Stripe mode, so the account was not disabled." };
  }
  if (input.ownership !== "ok") {
    return { action: "refuse", error: "The subscription could not be verified in this Stripe mode, so the account was not disabled." };
  }
  return { action: "cancel" };
}

export type ReconcileIssue =
  | "mode_mismatch"
  | "unverified_customer"
  | "paid_in_app_not_in_stripe"
  | "paid_in_stripe_free_in_app"
  | "duplicate_subscriptions"
  | "tier_mismatch";

export const RECONCILE_LABEL: Record<ReconcileIssue, string> = {
  mode_mismatch: "Stored in the other Stripe mode",
  unverified_customer: "Customer can't be verified in this Stripe mode",
  paid_in_app_not_in_stripe: "Paid in the app, no live Stripe subscription",
  paid_in_stripe_free_in_app: "Live in Stripe, not paid in the app",
  duplicate_subscriptions: "More than one live subscription",
  tier_mismatch: "App plan doesn't match the Stripe price",
};

export function reconcileIssues(input: {
  plan: AccountAccess["plan"];
  customerId: string | null;
  storedLivemode: boolean | null;
  currentLivemode: boolean;
  ownership: CustomerOwnership;
  liveSubscriptionCount: number;
  stripeTier: "free" | "paid" | "unlimited" | null;
}): ReconcileIssue[] {
  if (!input.customerId) return [];
  if (input.storedLivemode != null && input.storedLivemode !== input.currentLivemode) return ["mode_mismatch"];
  if (input.ownership !== "ok") return ["unverified_customer"];
  const issues: ReconcileIssue[] = [];
  if (input.liveSubscriptionCount > 1) issues.push("duplicate_subscriptions");
  const appPaid = input.plan === "paid" || input.plan === "unlimited";
  const stripePaid = input.stripeTier === "paid" || input.stripeTier === "unlimited";
  if (appPaid && !stripePaid) issues.push("paid_in_app_not_in_stripe");
  if ((input.plan === "none" || input.plan === "free") && stripePaid) issues.push("paid_in_stripe_free_in_app");
  if (appPaid && stripePaid && input.stripeTier && input.plan !== input.stripeTier) issues.push("tier_mismatch");
  return issues;
}

export function disabledAccountEmailCopy() {
  return {
    subject: "Your Simply Fit account was disabled",
    text: `Your Simply Fit account was disabled. Any subscription on the account has been canceled and will not renew.\n\nIf this was a mistake, write to ${SUPPORT_EMAIL}.`,
  };
}

export function disableEmailFailedMessage(subscriptionCanceled: boolean) {
  if (subscriptionCanceled) {
    return "The subscription was canceled, but the email failed, so the account was not disabled. Try again to send the email and finish disabling.";
  }
  return "The account email could not be sent, so the account was not disabled.";
}
