import { after, NextResponse } from "next/server";
import type Stripe from "stripe";
import { shouldIgnoreStripeWebhook, webhookShouldProcess } from "@/lib/billing-safety";
import { customerIdFromCharge, currentStripeLivemode, getStripe, syncCustomerSubscription } from "@/lib/stripe-server";
import { safeError } from "@/lib/safe-log";
import { getPostHogClient } from "@/lib/posthog-server";
import { flushPostHogLogs, postHogLog } from "@/lib/posthog-logs";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import type { BillingState } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

function customerId(value: string | { id: string } | null | undefined) {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}

function signingSecrets() {
  return [process.env.STRIPE_WEBHOOK_SECRET, process.env.STRIPE_WEBHOOK_SECRET_LOCAL].filter((value): value is string => Boolean(value));
}

async function requireSync(customer: string | null, livemode: boolean, patch: Partial<BillingState> = {}) {
  if (!customer) throw new Error("Stripe event had no customer.");
  const result = await syncCustomerSubscription(customer, patch, livemode);
  if (result !== "updated") throw new Error("Stripe customer is not on an account.");
}

export async function POST(req: Request) {
  const stripe = getStripe();
  const secrets = signingSecrets();
  if (!stripe || secrets.length === 0) return NextResponse.json({ error: "Stripe webhooks are not configured." }, { status: 503 });

  const signature = req.headers.get("stripe-signature");
  if (!signature) return NextResponse.json({ error: "Missing Stripe signature." }, { status: 400 });

  const payload = await req.text();
  let event: Stripe.Event | null = null;
  for (const secret of secrets) {
    try {
      event = stripe.webhooks.constructEvent(payload, signature, secret);
      break;
    } catch {
      event = null;
    }
  }
  if (!event) return NextResponse.json({ error: "Invalid Stripe signature." }, { status: 400 });

  const mode = currentStripeLivemode();
  if (shouldIgnoreStripeWebhook(event.livemode, mode)) {
    return NextResponse.json({ received: true, ignored: true });
  }

  const admin = getSupabaseAdmin();
  if (!admin) return NextResponse.json({ error: "Stripe webhooks are not configured." }, { status: 503 });

  const existing = await admin.from("stripe_events").select("status").eq("id", event.id).maybeSingle();
  if (existing.error) {
    safeError("stripe event log", existing.error);
    return NextResponse.json({ error: "Webhook handler failed." }, { status: 500 });
  }
  const prior = existing.data?.status === "completed" ? "completed" : existing.data ? "pending" : "absent";
  if (!webhookShouldProcess(prior)) return NextResponse.json({ received: true });

  if (prior === "absent") {
    const logged = await admin.from("stripe_events").insert({ id: event.id, type: event.type, status: "pending" });
    if (logged.error?.code === "23505") {
      const again = await admin.from("stripe_events").select("status").eq("id", event.id).maybeSingle();
      if (again.data?.status === "completed") return NextResponse.json({ received: true });
    } else if (logged.error) {
      safeError("stripe event log", logged.error);
      return NextResponse.json({ error: "Webhook handler failed." }, { status: 500 });
    }
  }

  try {
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded": {
        const session = event.data.object as Stripe.Checkout.Session;
        if (session.mode !== "subscription") break;
        if (event.type === "checkout.session.completed" && session.payment_status !== "paid" && session.payment_status !== "no_payment_required") break;
        await requireSync(customerId(session.customer), event.livemode);
        const buyerId = session.client_reference_id ?? session.metadata?.user_id;
        const posthog = getPostHogClient();
        if (posthog && buyerId) {
          posthog.capture({
            distinctId: buyerId,
            event: "subscription_activated",
            properties: { plan: session.metadata?.plan ?? null, stripe_event_type: event.type, livemode: event.livemode },
          });
          await posthog.flush().catch(() => {});
        }
        postHogLog("info", "stripe subscription checkout processed", { stripe_event_type: event.type, plan: session.metadata?.plan ?? "unknown", livemode: event.livemode });
        break;
      }
      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted": {
        const subscription = event.data.object as Stripe.Subscription;
        await requireSync(customerId(subscription.customer), event.livemode);
        break;
      }
      case "invoice.paid":
      case "invoice.payment_failed": {
        const invoice = event.data.object as Stripe.Invoice;
        await requireSync(customerId(invoice.customer), event.livemode);
        break;
      }
      case "charge.dispute.created": {
        const dispute = event.data.object as Stripe.Dispute;
        const charge = typeof dispute.charge === "string" ? dispute.charge : dispute.charge?.id;
        if (!charge) break;
        await requireSync(await customerIdFromCharge(charge), event.livemode, { disputed: true });
        break;
      }
      case "charge.refunded": {
        const charge = event.data.object as Stripe.Charge;
        await requireSync(customerId(charge.customer), event.livemode, { refunded: true });
        break;
      }
      case "radar.early_fraud_warning.created": {
        const warning = event.data.object as Stripe.Radar.EarlyFraudWarning;
        const charge = typeof warning.charge === "string" ? warning.charge : warning.charge?.id;
        if (!charge) break;
        await requireSync(await customerIdFromCharge(charge), event.livemode, { fraudWarning: true });
        break;
      }
      default:
        break;
    }
    const done = await admin.from("stripe_events").update({ status: "completed", error: null }).eq("id", event.id);
    if (done.error) {
      safeError("stripe event log", done.error);
      return NextResponse.json({ error: "Webhook handler failed." }, { status: 500 });
    }
    after(flushPostHogLogs);
    return NextResponse.json({ received: true });
  } catch (error) {
    safeError(`stripe webhook ${event.type}`, error);
    postHogLog("error", "stripe webhook handler failed", { stripe_event_type: event.type });
    after(flushPostHogLogs);
    const message = error instanceof Error ? error.message.slice(0, 180) : "failed";
    await admin.from("stripe_events").update({ error: message }).eq("id", event.id);
    return NextResponse.json({ error: "Webhook handler failed." }, { status: 500 });
  }
}
