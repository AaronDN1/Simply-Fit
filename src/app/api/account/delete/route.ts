import { NextResponse } from "next/server";
import { isCrossSiteWrite } from "@/lib/origin";
import { accountDeletionPlan, cancelFailedMessage } from "@/lib/account-delete";
import { readBillingAccount } from "@/lib/billing-store";
import { assertOwnedCustomer, cancelAllSubscriptions, currentStripeLivemode, getStripe } from "@/lib/stripe-server";
import { getRequestUser, getSupabaseAdmin } from "@/lib/supabase/server";
import { hasRecentAuthentication } from "@/lib/aal";

export const runtime = "nodejs";

/** Cancels live Stripe subscriptions, then deletes the auth user. A failed cancel keeps the account. */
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

  try {
    const account = await readBillingAccount(admin, auth.user.id);
    if (account.customerId) {
      const stripe = getStripe();
      const mode = currentStripeLivemode();
      const wrongMode = account.stripeLivemode != null && mode != null && account.stripeLivemode !== mode;
      const ownership = !stripe ? "ok" : wrongMode ? "wrong_mode" : await assertOwnedCustomer(account.customerId, auth.user.id);
      const plan = accountDeletionPlan({ customerId: account.customerId, stripeReady: Boolean(stripe), ownership });
      if (plan.action === "keep") return NextResponse.json({ error: plan.error }, { status: plan.status });
      if (stripe && ownership === "ok") await cancelAllSubscriptions(account.customerId);
    }
  } catch {
    return NextResponse.json({ error: cancelFailedMessage() }, { status: 502 });
  }

  const { error } = await admin.auth.admin.deleteUser(auth.user.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
