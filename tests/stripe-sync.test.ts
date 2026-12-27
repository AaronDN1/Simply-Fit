import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  read: vi.fn(),
  listSubs: vi.fn(),
  cancelSub: vi.fn(),
  claimRpc: vi.fn(),
  releaseRpc: vi.fn(),
}));

vi.mock("@/lib/billing-store", () => ({
  readBillingAccount: mocks.read,
  saveBillingAccount: mocks.save,
  rememberCustomer: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseAdmin: () => ({
    from: (table: string) => {
      if (table !== "billing_accounts") throw new Error(table);
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: { user_id: "user-1" }, error: null }),
          }),
        }),
      };
    },
    rpc: (name: string) => {
      if (name === "claim_billing_sync") return mocks.claimRpc();
      if (name === "release_billing_sync") return mocks.releaseRpc();
      throw new Error(name);
    },
  }),
}));

vi.mock("stripe", () => ({
  default: class {
    subscriptions = {
      list: mocks.listSubs,
      cancel: mocks.cancelSub,
    };
    customers = {
      retrieve: async () => ({ id: "cus_1", deleted: false, metadata: { user_id: "user-1" } }),
    };
  },
}));

import { syncCustomerSubscription } from "@/lib/stripe-server";

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_" + "a".repeat(24));
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-key");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://test.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
  mocks.claimRpc.mockResolvedValue({ data: true, error: null });
  mocks.releaseRpc.mockResolvedValue({ data: true, error: null });
  mocks.cancelSub.mockResolvedValue({});
  mocks.read.mockResolvedValue({
    userId: "user-1",
    plan: "granted",
    customerId: "cus_1",
    subscriptionId: null,
    stripeLivemode: false,
    disputed: false,
    refunded: false,
    fraudWarning: false,
  });
  mocks.listSubs.mockResolvedValue({ data: [], has_more: false });
  mocks.save.mockResolvedValue(undefined);
});

describe("syncCustomerSubscription", () => {
  it("keeps complimentary access when Stripe shows no live subscription", async () => {
    const result = await syncCustomerSubscription("cus_1", {}, false);
    expect(result).toBe("updated");
    expect(mocks.save).toHaveBeenCalledWith(expect.anything(), "user-1", expect.objectContaining({ plan: "granted" }));
  });

  it("returns unmatched when the event livemode differs from the configured key", async () => {
    const result = await syncCustomerSubscription("cus_1", {}, true);
    expect(result).toBe("unmatched");
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("maps an active paid subscription to the paid plan", async () => {
    mocks.read.mockResolvedValue({
      userId: "user-1",
      plan: "none",
      customerId: "cus_1",
      subscriptionId: null,
      stripeLivemode: false,
      disputed: false,
      refunded: false,
      fraudWarning: false,
    });
    mocks.listSubs.mockResolvedValue({
      data: [
        {
          id: "sub_paid",
          status: "active",
          created: 1,
          cancel_at_period_end: false,
          items: { data: [{ current_period_end: 1_700_000_000, price: { lookup_key: "simplyfit_paid_monthly" } }] },
        },
      ],
      has_more: false,
    });
    await syncCustomerSubscription("cus_1", {}, false);
    expect(mocks.save).toHaveBeenCalledWith(expect.anything(), "user-1", expect.objectContaining({ plan: "paid", subscriptionId: "sub_paid" }));
  });
});