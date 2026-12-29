import { beforeEach, expect, it, vi } from "vitest";
import { cancelSubscriptionsForDisable, createPlanPortal, createPortal } from "@/lib/stripe-server";

const mocks = vi.hoisted(() => ({
  expire: vi.fn(),
  cancel: vi.fn(),
  listPrices: vi.fn(),
  listConfigs: vi.fn(),
  listSubscriptions: vi.fn(),
  createSession: vi.fn(),
}));

vi.mock("stripe", () => ({
  default: class {
    prices = { list: mocks.listPrices };
    customers = { retrieve: async () => ({ metadata: { user_id: "u1" } }) };
    checkout = { sessions: { list: async () => ({ data: [{ id: "open", mode: "subscription" }] }), expire: mocks.expire } };
    subscriptions = { list: mocks.listSubscriptions, cancel: mocks.cancel };
    billingPortal = {
      configurations: { list: mocks.listConfigs },
      sessions: { create: mocks.createSession },
    };
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_" + "f".repeat(24));
  mocks.listConfigs.mockResolvedValue({ data: [{ id: "config_manage", metadata: { simplyfit: "account_management" } }] });
  mocks.listSubscriptions.mockResolvedValue({ data: [{ id: "sub_existing", status: "active" }], has_more: false });
  mocks.createSession.mockResolvedValue({ url: "https://billing.example.test/manage" });
});

it("keeps management and cancellation available without reading any sales prices", async () => {
  const returnUrl = "https://example.test/settings";
  await expect(createPortal("cus_existing", returnUrl)).resolves.toMatch(/\/manage$/);
  await expect(createPlanPortal({ customerId: "cus_existing", plan: "free", returnUrl })).resolves.toMatch(/\/manage$/);
  expect(mocks.listPrices).not.toHaveBeenCalled();
  expect(mocks.createSession).toHaveBeenLastCalledWith(expect.objectContaining({
    configuration: "config_manage",
    flow_data: expect.objectContaining({ type: "subscription_cancel", subscription_cancel: { subscription: "sub_existing" } }),
  }));
  vi.unstubAllEnvs();
});

it("expires open checkouts before canceling on account disable", async () => {
  await cancelSubscriptionsForDisable({ userId: "u1", customerId: "cus", stripeLivemode: false });
  expect(mocks.expire).toHaveBeenCalledWith("open");
  expect(mocks.cancel).toHaveBeenCalledWith("sub_existing");
  expect(mocks.expire.mock.invocationCallOrder[0]).toBeLessThan(mocks.cancel.mock.invocationCallOrder[0]);
  vi.unstubAllEnvs();
});
