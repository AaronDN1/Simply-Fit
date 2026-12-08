import { NextResponse } from "next/server";
import { isCrossSiteWrite } from "@/lib/origin";
import { z } from "zod";
import { getRequestUser, getSupabaseAdmin } from "@/lib/supabase/server";
import { billingFailure, createCheckout, createPlanPortal, currentStripeLivemode, findOrCreateCustomer, getStripe, hasLiveSubscription, publicOrigin, assertOwnedCustomer } from "@/lib/stripe-server";
import { claimCheckout, missingBillingMigration, readBillingAccount, releaseCheckout, saveBillingAccount } from "@/lib/billing-store";
import { checkoutBillingDecision } from "@/lib/billing-safety";
import { safeInternalPath } from "@/lib/redirect";

export const runtime = "nodejs";

const Body = z.object({
  plan: z.enum(["free", "paid", "unlimited"]),
  next: z.string().max(200).optional(),
});

function withFlag(path: string, flag: string) {
  const join = path.includes("?") ? "&" : "?";
  return `${path}${join}billing=${flag}`;
}

export async function POST(req: Request) {
  if (isCrossSiteWrite(req)) return NextResponse.json({ error: "Request blocked." }, { status: 403 });
  const auth = await getRequestUser(req);
  if (!auth.configured) return NextResponse.json({ error: "Subscriptions are available on the hosted app." }, { status: 400 });
  const stripe = getStripe();
  const mode = currentStripeLivemode();
  if (!stripe || mode == null) return NextResponse.json({ error: "Payments aren't configured yet." }, { status: 503 });

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose a plan." }, { status: 400 });

  const origin = publicOrigin(req.url);
  const next = safeInternalPath(parsed.data.next, "/settings");

  if (!auth.user) return NextResponse.json({ error: "Create an account before choosing a paid plan." }, { status: 401 });

  const admin = getSupabaseAdmin();
  if (!admin) return NextResponse.json({ error: "Payments aren't configured yet." }, { status: 503 });

  const { data, error } = await admin.from("profiles").select("email, display_name").eq("id", auth.user.id).maybeSingle();
  if (error || !data) return NextResponse.json({ error: "Couldn't read your account." }, { status: 500 });

  const token = crypto.randomUUID();
  let claimed = false;
  try {
    try {
      claimed = await claimCheckout(admin, auth.user.id, token);
    } catch (claimError) {
      if (missingBillingMigration(claimError)) {
        return NextResponse.json({ error: "Billing isn't ready yet. Apply the latest database migration." }, { status: 503 });
      }
      throw claimError;
    }
    if (!claimed) {
      return NextResponse.json({ error: "A checkout is already opening for this account. Wait a moment and try again." }, { status: 409 });
    }

    const account = await readBillingAccount(admin, auth.user.id);
    const ownership = account.customerId && !(account.stripeLivemode != null && account.stripeLivemode !== mode)
      ? await assertOwnedCustomer(account.customerId, auth.user.id)
      : "unchecked";
    const live = account.customerId && ownership === "ok" ? await hasLiveSubscription(account.customerId) : false;
    const decision = checkoutBillingDecision({
      requested: parsed.data.plan,
      accountPlan: account.plan,
      customerId: account.customerId,
      storedLivemode: account.stripeLivemode,
      currentLivemode: mode,
      ownership,
      hasLiveSubscription: live,
    });
    if (decision.action === "stop") return NextResponse.json({ error: decision.error }, { status: decision.status });

    if (decision.action === "portal") {
      const portal = await createPlanPortal({
        customerId: decision.customerId,
        plan: parsed.data.plan,
        returnUrl: `${origin}${withFlag("/settings", "updated")}`,
      });
      if (!portal) return NextResponse.json({ error: "Couldn't open the billing portal." }, { status: 502 });
      if (account.stripeLivemode == null) await saveBillingAccount(admin, auth.user.id, { stripeLivemode: mode });
      return NextResponse.json({ url: portal });
    }

    if (decision.action === "free") {
      await saveBillingAccount(admin, auth.user.id, { plan: "free" });
      return NextResponse.json({ url: `${origin}${withFlag("/settings", "updated")}` });
    }

    if (parsed.data.plan === "free") return NextResponse.json({ error: "Choose a plan." }, { status: 400 });
    const customerId = decision.customerId ?? await findOrCreateCustomer({
      userId: auth.user.id,
      email: (data.email as string) || auth.user.email,
      name: data.display_name as string,
      idempotencyKey: `sf_customer_${token}`,
    });
    if (account.stripeLivemode == null) await saveBillingAccount(admin, auth.user.id, { stripeLivemode: mode });
    const url = await createCheckout({
      customerId,
      plan: parsed.data.plan,
      successUrl: `${origin}${withFlag(next, "success")}`,
      cancelUrl: `${origin}${withFlag(next, "cancel")}`,
      userId: auth.user.id,
      idempotencyKey: `sf_checkout_${token}`,
    });
    if (!url) return NextResponse.json({ error: "Couldn't open secure checkout." }, { status: 502 });
    return NextResponse.json({ url });
  } catch (checkoutError) {
    if (missingBillingMigration(checkoutError)) {
      return NextResponse.json({ error: "Billing isn't ready yet. Apply the latest database migration." }, { status: 503 });
    }
    return NextResponse.json({ error: billingFailure(checkoutError) }, { status: 502 });
  } finally {
    if (claimed) await releaseCheckout(admin, auth.user.id, token).catch(() => undefined);
  }
}
