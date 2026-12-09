import { NextResponse } from "next/server";
import { isCrossSiteWrite } from "@/lib/origin";
import { z } from "zod";
import { getRequestUser, getSupabaseAdmin } from "@/lib/supabase/server";
import { billingFailure, createCheckout, createPlanPortal, currentStripeLivemode, findOrCreateCustomer, getStripe, hasLiveSubscription, publicOrigin, assertOwnedCustomer } from "@/lib/stripe-server";
import { claimCheckout, missingBillingMigration, readBillingAccount, releaseCheckout, saveBillingAccount, serverEntitlements } from "@/lib/billing-store";
import { checkoutBillingDecision } from "@/lib/billing-safety";
import { safeInternalPath } from "@/lib/redirect";
import { ADULT_AGE } from "@/lib/legal";
import { confirmedBodyAge } from "@/lib/onboarding-body";
import { liveCheckoutEnabled } from "@/lib/launch";
import { getPostHogClient } from "@/lib/posthog-server";
import { logToPostHog } from "@/lib/posthog-logs";

export const runtime = "nodejs";
export const maxDuration = 60;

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
  if (!auth.user) return NextResponse.json({ error: "Sign in before choosing a plan." }, { status: 401 });

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose a plan." }, { status: 400 });

  const origin = publicOrigin(req.url);
  const next = safeInternalPath(parsed.data.next, "/settings");


  const admin = getSupabaseAdmin();
  if (!admin) return NextResponse.json({ error: "Payments aren't configured yet." }, { status: 503 });

  const token = crypto.randomUUID();
  let claimed = false;
  try {
    const { data, error } = await admin.from("profiles").select("email, display_name, intake, plan, onboarded_at").eq("id", auth.user.id).maybeSingle();
    if (error) return NextResponse.json({ error: "Couldn't read your account." }, { status: 503 });
    if (parsed.data.plan !== "free") {
      const age = confirmedBodyAge(data?.intake);
      if (!data?.onboarded_at || !data.plan || age === null) {
        return NextResponse.json({ error: "Confirm your age and complete your plan before subscribing.", needsOnboarding: true }, { status: 409 });
      }
      if (age < ADULT_AGE) {
        return NextResponse.json({ error: `Paid subscriptions are available from age ${ADULT_AGE}. You can use your plan on Free.` }, { status: 403 });
      }
      const access = await serverEntitlements(admin, auth.user.id);
      if (access.disabled) return NextResponse.json({ error: "This account is disabled." }, { status: 403 });
      if (access.legal.state !== "accepted") {
        return NextResponse.json({ error: "Review the current agreements before subscribing.", needsOnboarding: true }, { status: 409 });
      }
    }
    const stripe = getStripe();
    const mode = currentStripeLivemode();
    if (!stripe || mode == null) return NextResponse.json({ error: "Payments aren't configured yet." }, { status: 503 });
    if (parsed.data.plan !== "free" && mode && !liveCheckoutEnabled()) {
      return NextResponse.json({ error: "New paid subscriptions aren't open yet. You can keep using Free." }, { status: 503 });
    }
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
    if (account.deletionState) return NextResponse.json({ error: "Account deletion is pending. Open Settings to finish it." }, { status: 409 });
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
      email: (data?.email as string | undefined) || auth.user.email,
      name: data?.display_name as string | undefined,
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
    const posthog = getPostHogClient();
    posthog?.capture({ distinctId: auth.user.id, event: "checkout_started", properties: { plan: parsed.data.plan, from_path: next } });
    await posthog?.flush().catch(() => {});
    logToPostHog("info", "Stripe checkout session created", { plan: parsed.data.plan, posthogDistinctId: auth.user.id });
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
