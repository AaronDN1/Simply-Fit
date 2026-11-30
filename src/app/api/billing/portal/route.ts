import { NextResponse } from "next/server";
import { getRequestUser, getSupabaseAdmin } from "@/lib/supabase/server";
import { assertOwnedCustomer, billingFailure, createPortal, getStripe, publicOrigin } from "@/lib/stripe-server";
import { readBillingAccount } from "@/lib/billing-store";
import type { BillingAccountRecord } from "@/lib/authority";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const auth = await getRequestUser(req);
  if (!auth.configured) return NextResponse.json({ error: "Subscriptions are available on the hosted app." }, { status: 400 });
  if (!auth.user) return NextResponse.json({ error: "Sign in to manage a subscription." }, { status: 401 });
  if (!getStripe() || !getSupabaseAdmin()) return NextResponse.json({ error: "Payments aren't configured yet." }, { status: 503 });

  const admin = getSupabaseAdmin()!;
  let account: BillingAccountRecord;
  try {
    account = await readBillingAccount(admin, auth.user.id);
  } catch {
    return NextResponse.json({ error: "Billing isn't ready yet. Apply the latest database migration." }, { status: 503 });
  }
  const customerId = account.customerId;
  if (!customerId) return NextResponse.json({ error: "There's no subscription on this account yet." }, { status: 400 });

  try {
    const owned = await assertOwnedCustomer(customerId, auth.user.id);
    if (owned === "mismatch") return NextResponse.json({ error: "Billing for this account doesn't match Stripe." }, { status: 403 });
    if (owned !== "ok") return NextResponse.json({ error: "There's no subscription on this account yet." }, { status: 400 });
    const origin = publicOrigin(req.url);
    const url = await createPortal(customerId, `${origin}/settings`);
    if (!url) return NextResponse.json({ error: "Couldn't open the billing portal." }, { status: 502 });
    return NextResponse.json({ url });
  } catch (error) {
    return NextResponse.json({ error: billingFailure(error) }, { status: 502 });
  }
}
