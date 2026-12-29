vi.mock("@/lib/action-limit", () => ({ actionLimit: async () => null }));
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  admin: vi.fn(),
  stripe: vi.fn(),
  claim: vi.fn(),
  release: vi.fn(),
  billing: vi.fn(),
  attach: vi.fn(),
  log: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  getRequestUser: mocks.user,
  getSupabaseAdmin: mocks.admin,
}));

vi.mock("@/lib/stripe-server", () => ({
  getStripe: mocks.stripe,
  claimCustomerForUser: mocks.attach,
}));

vi.mock("@/lib/billing-store", () => ({
  claimCheckout: mocks.claim,
  releaseCheckout: mocks.release,
  readBillingAccount: mocks.billing,
}));

vi.mock("@/lib/safe-log", () => ({
  safeError: mocks.log,
}));

import { POST } from "@/app/api/billing/claim/route";

function claim(origin = "https://app.example") {
  return new Request("https://app.example/api/billing/claim", {
    method: "POST",
    headers: { origin, cookie: "session=1" },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.admin.mockReturnValue({});
  mocks.stripe.mockReturnValue({});
  mocks.claim.mockResolvedValue(true);
  mocks.release.mockResolvedValue(undefined);
  mocks.billing.mockResolvedValue({ deletionState: null });
  mocks.attach.mockResolvedValue(true);
});

describe("POST /api/billing/claim", () => {
  it("blocks cross-site writes", async () => {
    expect((await POST(claim("https://evil.example"))).status).toBe(403);
  });

  it("returns attached false without raising when prerequisites are missing", async () => {
    mocks.user.mockResolvedValue({ user: null });
    const res = await POST(claim());
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ attached: false });
    expect(mocks.attach).not.toHaveBeenCalled();
  });

  it("skips attachment while account deletion is pending", async () => {
    mocks.user.mockResolvedValue({ user: { id: "u1", email: "a@b.com" } });
    mocks.billing.mockResolvedValue({ deletionState: "closing_billing" });
    const res = await POST(claim());
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ attached: false });
    expect(mocks.attach).not.toHaveBeenCalled();
    expect(mocks.release).toHaveBeenCalled();
  });

  it("attaches a Stripe customer when the lease is available", async () => {
    mocks.user.mockResolvedValue({ user: { id: "u1", email: "a@b.com" } });
    const res = await POST(claim());
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ attached: true });
    expect(mocks.attach).toHaveBeenCalledWith("u1", "a@b.com");
  });
});