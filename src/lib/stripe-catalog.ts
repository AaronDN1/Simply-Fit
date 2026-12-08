import type Stripe from "stripe";

export type CatalogSpec = {
  lookupKey: string;
  name: string;
  unitAmount: number;
  currency: "usd";
  interval: "month";
};

export class StripeCatalogError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StripeCatalogError";
  }
}

/** True when an active Stripe price matches what Simply Fit sells. */
export function catalogPriceMatches(
  price: Pick<Stripe.Price, "active" | "unit_amount" | "currency" | "recurring">,
  spec: Pick<CatalogSpec, "unitAmount" | "currency" | "interval">,
) {
  if (!price.active) return false;
  if (price.unit_amount !== spec.unitAmount) return false;
  if (price.currency !== spec.currency) return false;
  if (price.recurring?.interval !== spec.interval || price.recurring.interval_count !== 1) return false;
  if (price.recurring.usage_type !== "licensed") return false;
  return true;
}
