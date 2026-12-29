import { actionLimit } from "@/lib/action-limit";
import { NextResponse } from "next/server";
import { isCrossSiteWrite } from "@/lib/origin";
import { z } from "zod";
import { readBillingAccount, saveBillingAccount } from "@/lib/billing-store";
import { getStripe } from "@/lib/stripe-server";
import { getRequestUser, getSupabaseAdmin } from "@/lib/supabase/server";

export const runtime = "nodejs";

const Body = z.object({ plan: z.literal("free") });

/** Lets a signed-in person choose Free. It cannot grant a paid or complimentary plan. */
export async function POST(req: Request) {
  if (isCrossSiteWrite(req)) return NextResponse.json({ error: "Request blocked." }, { status: 403 });
  const auth = await getRequestUser(req);
  if (!auth.configured) return NextResponse.json({ error: "Plan choice is saved with the hosted account." }, { status: 400 });
  if (!auth.user) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const admin = getSupabaseAdmin();
  if (!admin) return NextResponse.json({ error: "Plans aren't configured on this server yet." }, { status: 501 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose the free plan from the app." }, { status: 400 });

  const limited = await actionLimit(admin, auth.user.id, "choose");
  if (limited) return limited;
  try {
    const account = await readBillingAccount(admin, auth.user.id);
    if (account.disabledAt || account.deletionState) return NextResponse.json({ error: "This account is unavailable." }, { status: 403 });
    if (account.plan === "paid" || account.plan === "unlimited" || account.plan === "granted") {
      return NextResponse.json({ error: "Change a paid plan from billing." }, { status: 409 });
    }
    const stripe = getStripe();
    if (stripe && account.customerId) {
      const subs = await stripe.subscriptions.list({ customer: account.customerId, status: "all", limit: 10 });
      const live = subs.data.some((item) => item.status === "active" || item.status === "trialing" || item.status === "past_due");
      if (live) return NextResponse.json({ error: "Cancel the subscription from billing before moving to Free." }, { status: 409 });
    }
    await saveBillingAccount(admin, auth.user.id, { plan: "free" });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Couldn't save that plan." }, { status: 500 });
  }
}
