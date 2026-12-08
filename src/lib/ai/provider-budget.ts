import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase/server";

export class ProviderBudgetUnavailable extends Error {
  constructor() {
    super("AI is temporarily at capacity. You can keep logging manually.");
  }
}

export async function reserveProviderCall(signal?: AbortSignal) {
  signal?.throwIfAborted();
  const configured = process.env.AI_PROVIDER_DAY_LIMIT ?? "1200";
  const limit = /^\d+$/.test(configured) ? Number(configured) : NaN;
  const admin = getSupabaseAdmin();
  if (!admin || !Number.isInteger(limit) || limit <= 0 || limit > 1_000_000) throw new ProviderBudgetUnavailable();
  const { data, error } = await admin.rpc("reserve_ai_provider_call", { p_limit: limit });
  if (error || data !== true) throw new ProviderBudgetUnavailable();
  signal?.throwIfAborted();
}
