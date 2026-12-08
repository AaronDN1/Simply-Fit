import "server-only";
import { productionOrigin } from "@/lib/site-url";

export function legalOperator() {
  const name = process.env.LEGAL_OPERATOR_NAME?.trim();
  const location = process.env.LEGAL_OPERATOR_LOCATION?.trim();
  const address = process.env.LEGAL_OPERATOR_ADDRESS?.trim();
  return name && location && address ? { name, location, address } : null;
}

export function providerDayLimit() {
  const raw = process.env.AI_PROVIDER_DAY_LIMIT ?? "1200";
  const limit = /^\d+$/.test(raw) ? Number(raw) : NaN;
  return Number.isInteger(limit) && limit > 0 && limit <= 1_000_000 ? limit : 0;
}

/** Restores AI for existing hosted setups. An explicit false or a zero budget pauses it. */
export function hostedAiEnabled() {
  const enabled = process.env.ENABLE_HOSTED_AI?.trim().toLowerCase() || "true";
  return enabled === "true" &&
    Boolean(process.env.OPENAI_API_KEY?.trim() && process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()) &&
    providerDayLimit() > 0;
}

export function liveCheckoutEnabled() {
  return process.env.ENABLE_LIVE_BILLING === "true" &&
    Boolean(productionOrigin(process.env.NEXT_PUBLIC_SITE_URL)) &&
    Boolean(legalOperator()) &&
    hostedAiEnabled();
}
