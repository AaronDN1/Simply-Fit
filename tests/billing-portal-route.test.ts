vi.mock("@/lib/action-limit", () => ({ actionLimit: async () => null }));
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  admin: vi.fn(),
  stripe: vi.fn(),
  livemode: vi.fn(),
  billing: vi.fn(),
  ownership: vi.fn(),
  portal: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  getRequestUser: mocks.user,
  getSupabaseAdmin: mocks.admin,
}));

vi.mock("@/lib/stripe-server", () => ({
  getStripe: mocks.stripe,
  currentStripeLivemode: mocks.livemode,
  publicOrigin: () => "https://app.example",
  assertOwnedCustomer: mocks.ownership,
  createPortal: mocks.portal,
  billingFailure: (error: unknown) => (error instanceof Error ? error.message : "failed"),
}));

vi.mock("@/lib/billing-store", () => ({
  readBillingAccount: mocks.billing,
  saveBillingAccount: vi.fn(),
}));

import { POST } from "@/app/api/billing/portal/route";

function portal(origin = "https://app.example") {
  return new Request("https://app.example/api/billing/portal", {
    method: "POST",
    headers: { origin, cookie: "session=1" },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.admin.mockReturnValue({});
  mocks.stripe.mockReturnValue({});
  mocks.livemode.mockReturnValue(true);
  mocks.user.mockResolvedValue({ configured: true, user: { id: "u1" } });
  mocks.billing.mockResolvedValue({ customerId: "cus_1", stripeLivemode: false, plan: "paid" });
  mocks.ownership.mockResolvedValue("ok");
  mocks.portal.mockResolvedValue("https://billing.example/portal");
});

describe("POST /api/billing/portal", () => {
  it("blocks cross-site writes", async () => {
    expect((await POST(portal("https://evil.example"))).status).toBe(403);
  });

  it("refuses when the saved customer is in the other Stripe mode", async () => {
    const res = await POST(portal());
    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({ error: expect.stringContaining("other Stripe mode") });
    expect(mocks.portal).not.toHaveBeenCalled();
  });

  it("opens the portal when mode and ownership match", async () => {
    mocks.billing.mockResolvedValue({ customerId: "cus_1", stripeLivemode: true, plan: "paid" });
    const res = await POST(portal());
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ url: "https://billing.example/portal" });
  });
});