import { NextResponse } from "next/server";
import { isCrossSiteWrite } from "@/lib/origin";
import { accountDeletionPlan } from "@/lib/account-delete";
import { claimCheckout, readBillingAccount, releaseCheckout, saveBillingAccount } from "@/lib/billing-store";
import { assertOwnedCustomer, cancelAllSubscriptions, closeCustomerCheckout, currentStripeLivemode, getStripe } from "@/lib/stripe-server";
import { getRequestUser, getSupabaseAdmin } from "@/lib/supabase/server";
import { hasRecentAuthentication } from "@/lib/aal";
import { safeError } from "@/lib/safe-log";
import { getPostHogClient } from "@/lib/posthog-server";
import { logToPostHog } from "@/lib/posthog-logs";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(req: Request) {
  const auth = await getRequestUser(req);
  if (!auth.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const result = await getSupabaseAdmin()?.from("billing_accounts").select("deletion_state").eq("user_id", auth.user.id).maybeSingle();
  if (!result || result.error) return NextResponse.json({ error: "Couldn't check deletion status." }, { status: 503 });
  return NextResponse.json({ pending: Boolean(result.data?.deletion_state) }, { headers: { "Cache-Control": "private, no-store" } });
}

/** Checkpoints billing before deleting Auth. Retrying resumes after the last completed step. */
export async function POST(req: Request) {
  if (isCrossSiteWrite(req)) return NextResponse.json({ error: "Request blocked." }, { status: 403 });
  const auth = await getRequestUser(req);
  if (!auth.configured) return NextResponse.json({ error: "Not available in local demo mode." }, { status: 400 });
  if (!auth.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!hasRecentAuthentication(auth.token)) {
    return NextResponse.json({ error: "Sign out and sign in again, then return here to confirm deletion." }, { status: 403 });
  }

  const admin = getSupabaseAdmin();
  if (!admin) return NextResponse.json({ error: "Account deletion isn't configured on this server yet." }, { status: 501 });

  const userId = auth.user.id;
  const lease = crypto.randomUUID();
  let claimed = false;
  let pending = false;
  let billingClosed = false;
  try {
    claimed = await claimCheckout(admin, userId, lease);
    if (!claimed) return NextResponse.json({ error: "Another account operation is in progress. Wait a moment and retry deletion." }, { status: 409 });

    const account = await readBillingAccount(admin, userId);
    pending = Boolean(account.deletionState);
    billingClosed = account.deletionState === "billing_closed";
    if (!billingClosed && account.customerId) {
      const stripe = getStripe();
      const mode = currentStripeLivemode();
      const wrongMode = account.stripeLivemode != null && mode != null && account.stripeLivemode !== mode;
      const ownership = !stripe ? "ok" : wrongMode ? "wrong_mode" : await assertOwnedCustomer(account.customerId, userId);
      const plan = accountDeletionPlan({ customerId: account.customerId, stripeReady: Boolean(stripe), ownership });
      if (plan.action === "keep") return NextResponse.json({ error: plan.error, pending }, { status: plan.status });
      if (!pending) {
        await saveBillingAccount(admin, userId, { deletionState: "closing_billing" });
        pending = true;
      }
      await closeCustomerCheckout(account.customerId);
      await cancelAllSubscriptions(account.customerId);
    }
    if (!billingClosed) {
      await saveBillingAccount(admin, userId, { deletionState: "billing_closed" });
      pending = true;
      billingClosed = true;
    }
    const { error } = await admin.auth.admin.deleteUser(userId);
    if (error && error.code !== "user_not_found") throw error;
    const posthog = getPostHogClient();
    posthog?.capture({ distinctId: userId, event: "account_deleted", properties: { had_billing_customer: Boolean(account.customerId) } });
    await posthog?.flush().catch(() => {});
    logToPostHog("info", "Account deletion completed", { had_billing_customer: Boolean(account.customerId), posthogDistinctId: userId });
    return NextResponse.json({ ok: true });
  } catch (error) {
    safeError("account deletion", error);
    logToPostHog("error", "Account deletion failed", { billing_closed: billingClosed, pending, posthogDistinctId: userId });
    const message = billingClosed
      ? "Billing is closed. Your data deletion is still pending. Try again to finish removing your account."
      : pending
        ? "Account deletion is pending while we finish closing billing. Try again shortly or contact support."
        : "Deletion could not start. Please try again.";
    return NextResponse.json({ error: message, pending }, { status: 503 });
  } finally {
    if (claimed) await releaseCheckout(admin, userId, lease).catch((error: unknown) => safeError("account deletion lease", error));
  }
}
