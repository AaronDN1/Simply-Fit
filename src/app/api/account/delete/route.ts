import { NextResponse } from "next/server";
import { accountDeletionPlan, cancelFailedMessage, subscriptionIdsToCancel } from "@/lib/account-delete";
import { readBillingAccount } from "@/lib/billing-store";
import { assertOwnedCustomer, getStripe } from "@/lib/stripe-server";
import { getRequestUser, getSupabaseAdmin } from "@/lib/supabase/server";

export const runtime = "nodejs";

/** Cancels live Stripe subscriptions, then deletes the auth user. A failed cancel keeps the account. */
export async function POST(req: Request) {
  const auth = await getRequestUser(req);
  if (!auth.configured) return NextResponse.json({ error: "Not available in local demo mode." }, { status: 400 });
  if (!auth.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const admin = getSupabaseAdmin();
  if (!admin) return NextResponse.json({ error: "Account deletion isn't configured on this server yet." }, { status: 501 });

  try {
    const account = await readBillingAccount(admin, auth.user.id);
    if (account.customerId) {
      const stripe = getStripe();
      const ownership = stripe ? await assertOwnedCustomer(account.customerId, auth.user.id) : "ok";
      const plan = accountDeletionPlan({ customerId: account.customerId, stripeReady: Boolean(stripe), ownership });
      if (plan.action === "keep") return NextResponse.json({ error: plan.error }, { status: plan.status });
      if (stripe && ownership === "ok") {
        const listed = await stripe.subscriptions.list({ customer: account.customerId, status: "all", limit: 100 });
        for (const id of subscriptionIdsToCancel(listed.data)) await stripe.subscriptions.cancel(id);
      }
    }
  } catch {
    return NextResponse.json({ error: cancelFailedMessage() }, { status: 502 });
  }

  const { error } = await admin.auth.admin.deleteUser(auth.user.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
