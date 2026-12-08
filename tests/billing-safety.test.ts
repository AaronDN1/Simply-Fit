import { describe, expect, it } from "vitest";
import { mapBillingAccount } from "../src/lib/authority";
import { accountDeletionPlan } from "../src/lib/account-delete";
import {
  checkoutBillingDecision,
  disableBillingDecision,
  disabledAccountEmailCopy,
  duplicateLiveSubscriptionIds,
  reconcileIssues,
  stripeLivemodeFromKey,
  subscriptionToKeep,
  shouldIgnoreStripeWebhook,
  webhookShouldProcess,
} from "../src/lib/billing-safety";

const subs = [
  { id: "sub_old", status: "active", created: 10 },
  { id: "sub_new", status: "active", created: 20 },
  { id: "sub_due", status: "past_due", created: 15 },
  { id: "sub_done", status: "canceled", created: 30 },
];

describe("stripe mode", () => {
  it("reads livemode from the secret key and from a billing row", () => {
    expect(stripeLivemodeFromKey("sk_live_abc")).toBe(true);
    expect(stripeLivemodeFromKey("rk_test_abc")).toBe(false);
    expect(stripeLivemodeFromKey("not-a-key")).toBeNull();
    expect(mapBillingAccount({ user_id: "user", stripe_livemode: false })?.stripeLivemode).toBe(false);
    expect(mapBillingAccount({ user_id: "user" })?.stripeLivemode).toBeNull();
  });
});

describe("webhook retry", () => {
  it("reprocesses a pending event and skips one that finished", () => {
    expect(webhookShouldProcess("absent")).toBe(true);
    expect(webhookShouldProcess("pending")).toBe(true);
    expect(webhookShouldProcess("completed")).toBe(false);
  });

  it("ignores webhooks from the other Stripe mode or when the key mode is unknown", () => {
    expect(shouldIgnoreStripeWebhook(true, false)).toBe(true);
    expect(shouldIgnoreStripeWebhook(false, true)).toBe(true);
    expect(shouldIgnoreStripeWebhook(true, true)).toBe(false);
    expect(shouldIgnoreStripeWebhook(false, null)).toBe(true);
  });
});

describe("duplicate subscriptions", () => {
  it("keeps the stored live subscription and cancels the other live ones", () => {
    expect(subscriptionToKeep(subs, "sub_due")).toBe("sub_due");
    expect(subscriptionToKeep(subs, "sub_missing")).toBe("sub_new");
    expect(duplicateLiveSubscriptionIds(subs, "sub_new")).toEqual(["sub_old", "sub_due"]);
    expect(duplicateLiveSubscriptionIds([{ id: "sub_done", status: "canceled", created: 1 }], null)).toEqual([]);
  });
});

describe("checkout mode", () => {
  it("does not treat another Stripe mode, or an unverified customer, as the current plan", () => {
    const base = {
      requested: "paid" as const,
      accountPlan: "paid" as const,
      customerId: "cus_test",
      storedLivemode: false,
      currentLivemode: true,
      ownership: "unchecked" as const,
      hasLiveSubscription: true,
    };
    expect(checkoutBillingDecision(base).action).toBe("stop");
    expect(checkoutBillingDecision({ ...base, storedLivemode: null, ownership: "missing", hasLiveSubscription: false })).toMatchObject({
      action: "stop",
      status: 409,
    });
    expect(checkoutBillingDecision({ ...base, storedLivemode: true, ownership: "ok", hasLiveSubscription: false }).action).toBe("checkout");
    expect(checkoutBillingDecision({ ...base, storedLivemode: true, ownership: "ok" })).toMatchObject({ action: "stop", error: "That's already your plan." });
    expect(checkoutBillingDecision({ ...base, requested: "unlimited", storedLivemode: true, ownership: "ok" })).toMatchObject({ action: "portal" });
    expect(checkoutBillingDecision({ ...base, customerId: null, storedLivemode: null, accountPlan: "none", hasLiveSubscription: false }).action).toBe("checkout");
  });
});

describe("disable and deletion", () => {
  it("refuses to disable or delete when the customer cannot be verified in this mode", () => {
    expect(disableBillingDecision({ customerId: null, storedLivemode: null, currentLivemode: true, ownership: "unchecked" }).action).toBe("skip");
    expect(disableBillingDecision({ customerId: "cus", storedLivemode: false, currentLivemode: true, ownership: "wrong_mode" }).action).toBe("refuse");
    expect(disableBillingDecision({ customerId: "cus", storedLivemode: null, currentLivemode: true, ownership: "missing" }).action).toBe("refuse");
    expect(disableBillingDecision({ customerId: "cus", storedLivemode: true, currentLivemode: true, ownership: "ok" }).action).toBe("cancel");
    expect(accountDeletionPlan({ customerId: "cus", stripeReady: true, ownership: "missing" }).action).toBe("keep");
    expect(accountDeletionPlan({ customerId: null, stripeReady: true, ownership: "ok" }).action).toBe("delete");
  });

  it("tells the user the subscription will not renew", () => {
    const email = disabledAccountEmailCopy();
    expect(email.subject).toContain("disabled");
    expect(email.text).toContain("will not renew");
    expect(email.text).toContain("smplyfitsupport@gmail.com");
  });
});

describe("reconciliation", () => {
  it("reports mode, missing customers, duplicate subscriptions, and plan drift", () => {
    expect(reconcileIssues({
      plan: "paid",
      customerId: "cus",
      storedLivemode: false,
      currentLivemode: true,
      ownership: "ok",
      liveSubscriptionCount: 2,
      stripeTier: "paid",
    })).toEqual(["mode_mismatch"]);
    expect(reconcileIssues({
      plan: "paid",
      customerId: "cus",
      storedLivemode: null,
      currentLivemode: true,
      ownership: "missing",
      liveSubscriptionCount: 0,
      stripeTier: null,
    })).toEqual(["unverified_customer"]);
    expect(reconcileIssues({
      plan: "free",
      customerId: "cus",
      storedLivemode: true,
      currentLivemode: true,
      ownership: "ok",
      liveSubscriptionCount: 2,
      stripeTier: "unlimited",
    })).toEqual(["duplicate_subscriptions", "paid_in_stripe_free_in_app"]);
    expect(reconcileIssues({
      plan: "paid",
      customerId: "cus",
      storedLivemode: true,
      currentLivemode: true,
      ownership: "ok",
      liveSubscriptionCount: 0,
      stripeTier: "free",
    })).toEqual(["paid_in_app_not_in_stripe"]);
  });
});
