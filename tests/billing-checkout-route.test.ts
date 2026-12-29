vi.mock("@/lib/action-limit", () => ({ actionLimit: async () => null }));
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  admin: vi.fn(),
  stripe: vi.fn(),
  livemode: vi.fn(),
  liveCheckout: vi.fn(),
  claim: vi.fn(),
  release: vi.fn(),
  billing: vi.fn(),
  entitlements: vi.fn(),
  ownership: vi.fn(),
  liveSub: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  getRequestUser: mocks.user,
  getSupabaseAdmin: mocks.admin,
}));

vi.mock("@/lib/launch", () => ({
  liveCheckoutEnabled: mocks.liveCheckout,
}));

vi.mock("@/lib/stripe-server", () => ({
  getStripe: mocks.stripe,
  currentStripeLivemode: mocks.livemode,
  publicOrigin: () => "https://app.example",
  assertOwnedCustomer: mocks.ownership,
  hasLiveSubscription: mocks.liveSub,
  findOrCreateCustomer: vi.fn(),
  createCheckout: vi.fn(),
  createPlanPortal: vi.fn(),
  billingFailure: (error: unknown) => (error instanceof Error ? error.message : "failed"),
}));

vi.mock("@/lib/billing-store", () => ({
  claimCheckout: mocks.claim,
  releaseCheckout: mocks.release,
  readBillingAccount: mocks.billing,
  saveBillingAccount: vi.fn(),
  serverEntitlements: mocks.entitlements,
  missingBillingMigration: () => false,
}));

import { POST } from "@/app/api/billing/checkout/route";

function checkout(body: unknown, origin = "https://app.example") {
  return new Request("https://app.example/api/billing/checkout", {
    method: "POST",
    headers: { "content-type": "application/json", origin, cookie: "session=1" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.admin.mockReturnValue({ from: vi.fn() });
  mocks.stripe.mockReturnValue({});
  mocks.livemode.mockReturnValue(false);
  mocks.liveCheckout.mockReturnValue(true);
  mocks.claim.mockResolvedValue(true);
  mocks.release.mockResolvedValue(undefined);
  mocks.billing.mockResolvedValue({ customerId: null, stripeLivemode: null, plan: "none", deletionState: null });
  mocks.ownership.mockResolvedValue("unchecked");
  mocks.liveSub.mockResolvedValue(false);
  mocks.entitlements.mockResolvedValue({ disabled: false, legal: { state: "accepted" } });
});

describe("POST /api/billing/checkout", () => {
  it("blocks cross-site cookie-authenticated writes", async () => {
    const res = await POST(checkout({ plan: "paid" }, "https://evil.example"));
    expect(res.status).toBe(403);
  });

  it("refuses checkout in local demo mode", async () => {
    mocks.user.mockResolvedValue({ configured: false, user: null });
    const res = await POST(checkout({ plan: "paid" }));
    expect(res.status).toBe(400);
  });

  it("requires sign-in", async () => {
    mocks.user.mockResolvedValue({ configured: true, user: null });
    const res = await POST(checkout({ plan: "paid" }));
    expect(res.status).toBe(401);
  });

  it("requires onboarding before paid checkout", async () => {
    mocks.user.mockResolvedValue({ configured: true, user: { id: "u1", email: "a@b.com" } });
    mocks.admin.mockReturnValue({
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: { email: "a@b.com", display_name: "A", intake: { age: 30 }, onboarded_at: null, plan: null },
              error: null,
            }),
          }),
        }),
      }),
    });
    const res = await POST(checkout({ plan: "paid" }));
    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({ needsOnboarding: true });
    expect(mocks.claim).not.toHaveBeenCalled();
  });

  it("refuses paid checkout for users under 18", async () => {
    mocks.user.mockResolvedValue({ configured: true, user: { id: "u1", email: "teen@b.com" } });
    mocks.admin.mockReturnValue({
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: {
                email: "teen@b.com",
                display_name: "Teen",
                intake: { age: 17, heightCm: 170, weightKg: 65, bodyConfirmed: true },
                onboarded_at: "2026-01-01T00:00:00.000Z",
                plan: { calorieTarget: 2000 },
              },
              error: null,
            }),
          }),
        }),
      }),
    });
    const res = await POST(checkout({ plan: "paid" }));
    expect(res.status).toBe(403);
    expect(mocks.claim).not.toHaveBeenCalled();
  });
});