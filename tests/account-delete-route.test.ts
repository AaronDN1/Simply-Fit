vi.mock("@/lib/action-limit", () => ({ actionLimit: async () => null }));
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BillingAccountRecord } from "@/lib/authority";

const checks = vi.hoisted(() => ({
  claim: vi.fn(),
  release: vi.fn(),
  billing: vi.fn(),
  save: vi.fn(),
  ownership: vi.fn(),
  closeCheckout: vi.fn(),
  cancelSubscriptions: vi.fn(),
  deleteUser: vi.fn(),
  log: vi.fn(),
}));

const billingSelect = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  getRequestUser: () => ({ configured: true, user: { id: "test-user" }, token: "recent" }),
  getSupabaseAdmin: () => ({
    auth: { admin: { deleteUser: checks.deleteUser } },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: billingSelect,
        }),
      }),
    }),
  }),
}));
vi.mock("@/lib/aal", () => ({ hasRecentAuthentication: () => true }));
vi.mock("@/lib/billing-store", () => ({
  claimCheckout: checks.claim, releaseCheckout: checks.release, readBillingAccount: checks.billing, saveBillingAccount: checks.save,
}));
vi.mock("@/lib/stripe-server", () => ({
  getStripe: () => ({}), currentStripeLivemode: () => false, assertOwnedCustomer: checks.ownership,
  closeCustomerCheckout: checks.closeCheckout, cancelAllSubscriptions: checks.cancelSubscriptions,
}));
vi.mock("@/lib/safe-log", () => ({ safeError: checks.log }));

import { GET, POST } from "@/app/api/account/delete/route";

function deleteRequest() {
  return new Request("https://test.example/api/account/delete", { method: "POST", headers: { authorization: "Bearer recent" } });
}

describe("account deletion status", () => {
  beforeEach(() => {
    billingSelect.mockResolvedValue({ data: { deletion_state: null }, error: null });
  });

  it("blocks cross-site cookie reads", async () => {
    const res = await GET(
      new Request("https://test.example/api/account/delete", {
        headers: { cookie: "s=1", "sec-fetch-site": "cross-site" },
      }),
    );
    expect(res.status).toBe(403);
    expect(billingSelect).not.toHaveBeenCalled();
  });
});

describe("account deletion recovery", () => {
  let checkpoint: BillingAccountRecord["deletionState"];

  beforeEach(() => {
    vi.resetAllMocks();
    checkpoint = null;
    checks.claim.mockResolvedValue(true);
    checks.release.mockResolvedValue(undefined);
    checks.ownership.mockResolvedValue("ok");
    checks.billing.mockImplementation(async () => ({ customerId: "customer", stripeLivemode: false, deletionState: checkpoint }));
    checks.save.mockImplementation(async (_admin, _user, patch) => { checkpoint = patch.deletionState; });
    checks.deleteUser.mockResolvedValue({ error: null });
  });

  it("resumes without touching Stripe when Auth failed after billing closed", async () => {
    checks.deleteUser.mockResolvedValueOnce({ error: { code: "unavailable" } });
    const first = await POST(deleteRequest());
    expect(first.status).toBe(503);
    expect(first.headers.get("set-cookie")).toBeNull();
    await expect(first.json()).resolves.toMatchObject({ pending: true });
    expect(checkpoint).toBe("billing_closed");
    const resumed = await POST(deleteRequest());
    expect(resumed.status).toBe(200);
    expect(resumed.headers.get("set-cookie")).toContain("sf_analytics_choice=; Path=/; Max-Age=0");
    expect(checks.closeCheckout).toHaveBeenCalledTimes(1);
    expect(checks.cancelSubscriptions).toHaveBeenCalledTimes(1);
    expect(checks.release).toHaveBeenCalledTimes(2);
  });

  it("keeps Auth intact until Stripe cleanup succeeds", async () => {
    checks.closeCheckout.mockRejectedValueOnce(new Error("temporary"));
    expect((await POST(deleteRequest())).status).toBe(503);
    expect(checkpoint).toBe("closing_billing");
    expect(checks.deleteUser).not.toHaveBeenCalled();
    expect((await POST(deleteRequest())).status).toBe(200);
    expect(checks.closeCheckout).toHaveBeenCalledTimes(2);
    expect(checks.deleteUser).toHaveBeenCalledTimes(1);
  });

  it("does not proceed when checkout holds the account lease", async () => {
    checks.claim.mockResolvedValue(false);
    expect((await POST(deleteRequest())).status).toBe(409);
    expect(checks.billing).not.toHaveBeenCalled();
    expect(checks.deleteUser).not.toHaveBeenCalled();
  });
});
