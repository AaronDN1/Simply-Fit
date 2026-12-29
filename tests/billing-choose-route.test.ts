vi.mock("@/lib/action-limit", () => ({ actionLimit: async () => null }));
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  admin: vi.fn(),
  billing: vi.fn(),
  save: vi.fn(),
  stripe: vi.fn(),
  listSubs: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  getRequestUser: mocks.user,
  getSupabaseAdmin: mocks.admin,
}));

vi.mock("@/lib/billing-store", () => ({
  readBillingAccount: mocks.billing,
  saveBillingAccount: mocks.save,
}));

vi.mock("@/lib/stripe-server", () => ({
  getStripe: mocks.stripe,
}));

import { POST } from "@/app/api/billing/choose/route";

function choose(origin = "https://app.example") {
  return new Request("https://app.example/api/billing/choose", {
    method: "POST",
    headers: { "content-type": "application/json", origin, cookie: "session=1" },
    body: JSON.stringify({ plan: "free" }),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.admin.mockReturnValue({});
  mocks.user.mockResolvedValue({ configured: true, user: { id: "u1" } });
  mocks.billing.mockResolvedValue({ plan: "none", customerId: null });
  mocks.stripe.mockReturnValue({ subscriptions: { list: mocks.listSubs } });
  mocks.listSubs.mockResolvedValue({ data: [] });
  mocks.save.mockResolvedValue(undefined);
});

describe("POST /api/billing/choose", () => {
  it("blocks cross-site writes", async () => {
    expect((await POST(choose("https://evil.example"))).status).toBe(403);
  });

  it("refuses when the account already has a paid plan", async () => {
    mocks.billing.mockResolvedValue({ plan: "paid", customerId: "cus_1" });
    expect((await POST(choose())).status).toBe(409);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("refuses when Stripe still shows a live subscription", async () => {
    mocks.billing.mockResolvedValue({ plan: "none", customerId: "cus_1" });
    mocks.listSubs.mockResolvedValue({ data: [{ status: "active" }] });
    expect((await POST(choose())).status).toBe(409);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("saves Free when no live subscription exists", async () => {
    const res = await POST(choose());
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true });
    expect(mocks.save).toHaveBeenCalledWith(mocks.admin(), "u1", { plan: "free" });
  });
});