import { beforeEach, describe, expect, it, vi } from "vitest";
import { StripeCatalogError } from "@/lib/stripe-catalog";

const safeError = vi.hoisted(() => vi.fn());

vi.mock("server-only", () => ({}));
vi.mock("@/lib/safe-log", () => ({ safeError }));
vi.mock("@/lib/billing-customer-queue", () => ({ runBillingCustomerWork: vi.fn() }));

import { billingFailure } from "@/lib/stripe-server";

beforeEach(() => {
  vi.resetAllMocks();
});

describe("billingFailure", () => {
  it("returns catalog errors without calling safeError", () => {
    const message = "Live price missing for simplyfit_paid_monthly.";
    expect(billingFailure(new StripeCatalogError(message))).toBe(message);
    expect(safeError).not.toHaveBeenCalled();
  });

  it("scrubs secrets from Stripe auth errors and alerts via safeError", () => {
    const message = billingFailure({ type: "StripeAuthenticationError", code: "api_key_invalid", message: "Invalid API Key: sk_test_***" });
    expect(message).toBe("Billing couldn't reach Stripe. Try again in a moment.");
    expect(safeError).toHaveBeenCalledWith("billing", { code: "api_key_invalid", status: 502 });
  });

  it("returns a safe user message for generic failures", () => {
    expect(billingFailure(new Error("card declined"))).toBe("card declined");
    expect(safeError).toHaveBeenCalledWith("billing", expect.any(Error));
  });
});