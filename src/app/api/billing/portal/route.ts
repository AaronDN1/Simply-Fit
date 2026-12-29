import { actionLimit } from "@/lib/action-limit";
import { NextResponse } from "next/server";
import { isCrossSiteWrite } from "@/lib/origin";
import { getRequestUser, getSupabaseAdmin } from "@/lib/supabase/server";
import { assertOwnedCustomer, billingFailure, createPortal, currentStripeLivemode, getStripe, publicOrigin } from "@/lib/stripe-server";
import { readBillingAccount, saveBillingAccount } from "@/lib/billing-store";
import type { BillingAccountRecord } from "@/lib/authority";

export const runtime = "nodejs";

export async function POST(req: Request) {
  if (isCrossSiteWrite(req)) return NextResponse.json({ error: "Request blocked." }, { status: 403 });
  const auth = await getRequestUser(req);
  if (!auth.configured) return NextResponse.json({ error: "Subscriptions are available on the hosted app." }, { status: 400 });
  if (!auth.user) return NextResponse.json({ error: "Sign in to manage a subscription." }, { status: 401 });
  if (!getStripe() || !getSupabaseAdmin()) return NextResponse.json({ error: "Payments aren't configured yet." }, { status: 503 });

  const admin = getSupabaseAdmin()!;
  const limited = await actionLimit(admin, auth.user.id, "portal");
  if (limited) return limited;
  let account: BillingAccountRecord;
  try {
    account = await readBillingAccount(admin, auth.user.id);
  } catch {
    return NextResponse.json({ error: "Billing isn't ready yet. Apply the latest database migration." }, { status: 503 });
  }
  const customerId = account.customerId;
  if (!customerId) return NextResponse.json({ error: "There's no subscription on this account yet." }, { status: 400 });
  const mode = currentStripeLivemode();
  if (account.stripeLivemode != null && mode != null && account.stripeLivemode !== mode) {
    return NextResponse.json({ error: "This account is billed in the other Stripe mode. Reconcile it before opening the billing portal." }, { status: 409 });
  }

  try {
    const owned = await assertOwnedCustomer(customerId, auth.user.id);
    if (owned === "mismatch") return NextResponse.json({ error: "Billing for this account doesn't match Stripe." }, { status: 403 });
    if (owned !== "ok") {
      return NextResponse.json({ error: "The saved billing customer isn't in this Stripe mode. Reconcile it before opening the billing portal." }, { status: 409 });
    }
    if (account.stripeLivemode == null && mode != null) await saveBillingAccount(admin, auth.user.id, { stripeLivemode: mode });
    const origin = publicOrigin(req.url);
    const url = await createPortal(customerId, `${origin}/settings`);
    if (!url) return NextResponse.json({ error: "Couldn't open the billing portal." }, { status: 502 });
    return NextResponse.json({ url });
  } catch (error) {
    return NextResponse.json({ error: billingFailure(error) }, { status: 502 });
  }
}
