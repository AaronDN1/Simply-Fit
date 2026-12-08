import { describe, expect, it } from "vitest";
import { catalogPriceMatches, StripeCatalogError } from "@/lib/stripe-catalog";
import { PAID_PRICE_CENTS, UNLIMITED_PRICE_CENTS } from "@/lib/billing";

describe("catalogPriceMatches", () => {
  const paid = { unitAmount: PAID_PRICE_CENTS, currency: "usd" as const, interval: "month" as const };

  it("accepts the expected paid price", () => {
    expect(
      catalogPriceMatches({ active: true, unit_amount: PAID_PRICE_CENTS, currency: "usd", recurring: { interval: "month", interval_count: 1, usage_type: "licensed" } as never }, paid),
    ).toBe(true);
  });

  it("refuses inactive, wrong amount, currency, or interval", () => {
    const base = { active: true, unit_amount: PAID_PRICE_CENTS, currency: "usd", recurring: { interval: "month", interval_count: 1, usage_type: "licensed" } as never };
    expect(catalogPriceMatches({ ...base, active: false }, paid)).toBe(false);
    expect(catalogPriceMatches({ ...base, unit_amount: UNLIMITED_PRICE_CENTS }, paid)).toBe(false);
    expect(catalogPriceMatches({ ...base, currency: "eur" }, paid)).toBe(false);
    expect(catalogPriceMatches({ ...base, recurring: { interval: "year" } as never }, paid)).toBe(false);
    expect(catalogPriceMatches({ ...base, recurring: { interval: "month", interval_count: 3, usage_type: "licensed" } as never }, paid)).toBe(false);
    expect(catalogPriceMatches({ ...base, recurring: { interval: "month", interval_count: 1, usage_type: "metered" } as never }, paid)).toBe(false);
  });

  it("names catalog errors for callers", () => {
    expect(new StripeCatalogError("x").name).toBe("StripeCatalogError");
  });
});
