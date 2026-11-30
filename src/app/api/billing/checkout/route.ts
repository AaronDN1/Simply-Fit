import { NextResponse } from "next/server";
import { z } from "zod";
import { getRequestUser, getSupabaseAdmin } from "@/lib/supabase/server";
import { assertOwnedCustomer, billingFailure, createCheckout, createPlanPortal, getStripe, publicOrigin, rememberCustomer } from "@/lib/stripe-server";
import { readBillingAccount, saveBillingAccount } from "@/lib/billing-store";
import { accountTier } from "@/lib/billing";
import type { BillingAccountRecord } from "@/lib/authority";

export const runtime = "nodejs";

const Body = z.object({
  plan: z.enum(["free", "paid", "unlimited"]),
  next: z.string().max(200).optional(),
});

function safePath(value: string | undefined, fallback: string) {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return fallback;
  return value;
}

function withFlag(path: string, flag: string) {
  const join = path.includes("?") ? "&" : "?";
  return `${path}${join}billing=${flag}`;
}

export async function POST(req: Request) {
  const auth = await getRequestUser(req);
  if (!auth.configured) return NextResponse.json({ error: "Subscriptions are available on the hosted app." }, { status: 400 });
  const stripe = getStripe();
  if (!stripe) return NextResponse.json({ error: "Payments aren't configured yet." }, { status: 503 });

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose a plan." }, { status: 400 });

  const origin = publicOrigin(req.url);
  const next = safePath(parsed.data.next, "/settings");

  if (!auth.user) return NextResponse.json({ error: "Create an account before choosing a paid plan." }, { status: 401 });

  const admin = getSupabaseAdmin();
  if (!admin) return NextResponse.json({ error: "Payments aren't configured yet." }, { status: 503 });

  const { data, error } = await admin.from("profiles").select("email, display_name").eq("id", auth.user.id).maybeSingle();
  if (error || !data) return NextResponse.json({ error: "Couldn't read your account." }, { status: 500 });
  let account: BillingAccountRecord;
  try {
    account = await readBillingAccount(admin, auth.user.id);
  } catch {
    return NextResponse.json({ error: "Billing isn't ready yet. Apply the latest database migration." }, { status: 503 });
  }
  if (account.plan === "granted") {
    return NextResponse.json({ error: "This account already includes Unlimited." }, { status: 400 });
  }
  if (accountTier(account.plan) === parsed.data.plan) {
    return NextResponse.json({ error: "That's already your plan." }, { status: 409 });
  }

  try {
    let customerId = account.customerId;
    if (customerId) {
      const owned = await assertOwnedCustomer(customerId, auth.user.id);
      if (owned === "mismatch") return NextResponse.json({ error: "Billing for this account doesn't match Stripe." }, { status: 403 });
      if (owned === "missing") customerId = null;
    }
    if (!customerId && parsed.data.plan !== "free") {
      const customer = await stripe.customers.create({
        email: (data.email as string) || auth.user.email || undefined,
        name: (data.display_name as string) || undefined,
        metadata: { user_id: auth.user.id },
      });
      customerId = customer.id;
      await rememberCustomer(auth.user.id, customerId);
    }

    const live = customerId
      ? await stripe.subscriptions.list({ customer: customerId, status: "all", limit: 10 }).then((subs) =>
          subs.data.some((item) => item.status === "active" || item.status === "trialing" || item.status === "past_due")
        )
      : false;

    if (live && customerId) {
      const portal = await createPlanPortal({
        customerId,
        plan: parsed.data.plan,
        returnUrl: `${origin}${withFlag("/settings", "updated")}`,
      });
      if (!portal) return NextResponse.json({ error: "Couldn't open the billing portal." }, { status: 502 });
      return NextResponse.json({ url: portal });
    }

    if (parsed.data.plan === "free") {
      await saveBillingAccount(admin, auth.user.id, { plan: "free" });
      return NextResponse.json({ url: `${origin}${withFlag("/settings", "updated")}` });
    }

    const url = await createCheckout({
      customerId,
      plan: parsed.data.plan,
      successUrl: `${origin}${withFlag(next, "success")}`,
      cancelUrl: `${origin}${withFlag(next, "cancel")}`,
    });
    if (!url) return NextResponse.json({ error: "Couldn't open secure checkout." }, { status: 502 });
    return NextResponse.json({ url });
  } catch (error) {
    return NextResponse.json({ error: billingFailure(error) }, { status: 502 });
  }
}
