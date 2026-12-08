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

/** Enable this only for a hosted launch scope whose AI disclosures and consent requirements have been reviewed. */
export function hostedAiEnabled() {
  const secret = process.env.AI_STATE_SECRET?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return process.env.ENABLE_HOSTED_AI === "true" &&
    Boolean(legalOperator() && process.env.OPENAI_API_KEY?.trim() && serviceKey && secret && secret.length >= 32 && secret !== serviceKey) &&
    providerDayLimit() > 0;
}

export function liveCheckoutEnabled() {
  return process.env.ENABLE_LIVE_BILLING === "true" &&
    Boolean(productionOrigin(process.env.NEXT_PUBLIC_SITE_URL)) &&
    hostedAiEnabled();
}
