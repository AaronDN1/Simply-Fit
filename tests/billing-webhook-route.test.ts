import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  constructEvent: vi.fn(),
  sync: vi.fn(),
  customerFromCharge: vi.fn(),
  livemode: vi.fn(),
  stripe: vi.fn(),
  admin: vi.fn(),
  log: vi.fn(),
}));

vi.mock("@/lib/stripe-server", () => ({
  getStripe: mocks.stripe,
  currentStripeLivemode: mocks.livemode,
  syncCustomerSubscription: mocks.sync,
  customerIdFromCharge: mocks.customerFromCharge,
}));

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseAdmin: mocks.admin,
}));

vi.mock("@/lib/safe-log", () => ({
  safeError: mocks.log,
}));

import { POST } from "@/app/api/billing/webhook/route";

const EVENT_ID = "evt_test_webhook";
const CUSTOMER = "cus_test_1";

function adminStub(existing: { status?: string } | null, options?: { insertError?: { code: string }; updateError?: unknown }) {
  const from = vi.fn((table: string) => {
    if (table !== "stripe_events") throw new Error(`unexpected table ${table}`);
    return {
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: existing, error: null }),
        }),
      }),
      insert: async () => ({ error: options?.insertError ?? null }),
      update: () => ({
        eq: async () => ({ error: options?.updateError ?? null }),
      }),
    };
  });
  return { from };
}

function webhookRequest(payload = "{}", signature = "sig_test") {
  return new Request("https://app.example/api/billing/webhook", {
    method: "POST",
    headers: { "stripe-signature": signature },
    body: payload,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_test");
  mocks.stripe.mockReturnValue({
    webhooks: { constructEvent: mocks.constructEvent },
  });
  mocks.livemode.mockReturnValue(false);
  mocks.sync.mockResolvedValue("updated");
  mocks.customerFromCharge.mockResolvedValue(CUSTOMER);
});

describe("POST /api/billing/webhook", () => {
  it("returns 503 when Stripe or webhook secrets are missing", async () => {
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "");
    mocks.stripe.mockReturnValue(null);
    const res = await POST(webhookRequest());
    expect(res.status).toBe(503);
  });

  it("returns 400 when the signature header is missing", async () => {
    mocks.admin.mockReturnValue(adminStub(null));
    const res = await POST(new Request("https://app.example/api/billing/webhook", { method: "POST", body: "{}" }));
    expect(res.status).toBe(400);
  });

  it("returns 400 when the signature is invalid", async () => {
    mocks.constructEvent.mockImplementation(() => {
      throw new Error("bad sig");
    });
    mocks.admin.mockReturnValue(adminStub(null));
    const res = await POST(webhookRequest());
    expect(res.status).toBe(400);
  });

  it("acknowledges events from the other Stripe mode without syncing", async () => {
    mocks.constructEvent.mockReturnValue({
      id: EVENT_ID,
      type: "customer.subscription.updated",
      livemode: true,
      data: { object: { customer: CUSTOMER } },
    });
    mocks.livemode.mockReturnValue(false);
    mocks.admin.mockReturnValue(adminStub(null));
    const res = await POST(webhookRequest());
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ received: true, ignored: true });
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it("skips when a duplicate insert races and the row already completed", async () => {
    mocks.constructEvent.mockReturnValue({
      id: EVENT_ID,
      type: "invoice.paid",
      livemode: false,
      data: { object: { customer: CUSTOMER } },
    });
    mocks.admin.mockReturnValue({
      from: vi.fn(() => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: { status: "completed" }, error: null }),
          }),
        }),
        insert: async () => ({ error: { code: "23505" } }),
        update: () => ({ eq: async () => ({ error: null }) }),
      })),
    });
    const res = await POST(webhookRequest());
    expect(res.status).toBe(200);
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it("skips processing when the event is already completed", async () => {
    mocks.constructEvent.mockReturnValue({
      id: EVENT_ID,
      type: "invoice.paid",
      livemode: false,
      data: { object: { customer: CUSTOMER } },
    });
    mocks.admin.mockReturnValue(adminStub({ status: "completed" }));
    const res = await POST(webhookRequest());
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ received: true });
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it("syncs a subscription event and marks the row completed", async () => {
    const event = {
      id: EVENT_ID,
      type: "customer.subscription.updated",
      livemode: false,
      data: { object: { customer: CUSTOMER } },
    };
    mocks.constructEvent.mockReturnValue(event);
    mocks.admin.mockReturnValue(adminStub(null));
    const res = await POST(webhookRequest());
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ received: true });
    expect(mocks.sync).toHaveBeenCalledWith(CUSTOMER, {}, false);
  });

  it("does not sync unpaid checkout.session.completed events", async () => {
    mocks.constructEvent.mockReturnValue({
      id: EVENT_ID,
      type: "checkout.session.completed",
      livemode: false,
      data: { object: { mode: "subscription", customer: CUSTOMER, payment_status: "unpaid" } },
    });
    mocks.admin.mockReturnValue(adminStub(null));
    const res = await POST(webhookRequest());
    expect(res.status).toBe(200);
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it("returns 500 and logs when sync fails, leaving the event retryable", async () => {
    mocks.constructEvent.mockReturnValue({
      id: EVENT_ID,
      type: "customer.subscription.updated",
      livemode: false,
      data: { object: { customer: CUSTOMER } },
    });
    mocks.sync.mockRejectedValue(new Error("Stripe customer is not on an account."));
    mocks.admin.mockReturnValue(adminStub(null));
    const res = await POST(webhookRequest());
    expect(res.status).toBe(500);
    expect(mocks.log).toHaveBeenCalled();
  });
});