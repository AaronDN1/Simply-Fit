import { SUPPORT_EMAIL } from "./legal";

const CLOSED = new Set(["canceled", "incomplete_expired"]);

function support(message: string) {
  return `${message} Write to ${SUPPORT_EMAIL} and we'll close the billing.`;
}

export function subscriptionIdsToCancel(subscriptions: { id: string; status: string }[]) {
  return subscriptions.filter((item) => !CLOSED.has(item.status)).map((item) => item.id);
}

/** Decides whether the auth user can be removed. A verified customer is canceled by the caller before this returns delete. */
export function accountDeletionPlan(input: {
  customerId: string | null;
  stripeReady: boolean;
  ownership: "ok" | "missing" | "mismatch" | "wrong_mode";
}): { action: "delete" } | { action: "keep"; status: 409 | 503; error: string } {
  if (!input.customerId) return { action: "delete" };
  if (!input.stripeReady) {
    return { action: "keep", status: 503, error: support("The subscription is still active, so the account was not deleted.") };
  }
  if (input.ownership === "wrong_mode") {
    return { action: "keep", status: 409, error: support("This subscription is in the other Stripe mode, so the account was not deleted.") };
  }
  if (input.ownership === "mismatch") {
    return { action: "keep", status: 409, error: support("Billing for this account doesn't match Stripe, so the account was not deleted.") };
  }
  if (input.ownership !== "ok") {
    return { action: "keep", status: 409, error: support("The subscription could not be verified in this Stripe mode, so the account was not deleted.") };
  }
  return { action: "delete" };
}

export function cancelFailedMessage() {
  return support("The subscription could not be canceled, so the account was not deleted.");
}
