import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { providerDayLimit } from "@/lib/launch";
import { usagePeriod } from "@/lib/plan-limits";
import type { AccountAccess } from "@/lib/types";

export class ProviderBudgetUnavailable extends Error {
  constructor(public status: 429 | 503 = 503) {
    super(status === 429
      ? "You’ve reached your plan’s monthly AI capacity. You can keep logging manually."
      : "AI is temporarily at capacity. You can keep logging manually.");
  }
}

export type ReserveProviderCall = (kind: "completion" | "transcription", signal?: AbortSignal) => Promise<void>;

export function createProviderReservation(
  userId: string,
  plan: AccountAccess["plan"],
  bucket: "nutrition" | "coach",
  images: number,
): ReserveProviderCall {
  const monthlyLimit = plan === "paid" ? 1800 : plan === "unlimited" || plan === "granted" ? 3600 : 400;
  const month = usagePeriod("month");
  return async (kind, signal) => {
    signal?.throwIfAborted();
    const admin = getSupabaseAdmin();
    const limit = providerDayLimit();
    if (!admin || !limit) throw new ProviderBudgetUnavailable();
    // Charge heavier calls more, and keep the reservation even if the provider fails.
    const amount = kind === "transcription" ? 3 : (bucket === "coach" ? 9 : 4) + 2 * images;
    const { data, error } = await admin.rpc("reserve_ai_provider_for_user", {
      p_user: userId, p_period: month, p_units: amount, p_monthly_limit: monthlyLimit, p_daily_limit: limit,
    });
    if (error || data !== "reserved") throw new ProviderBudgetUnavailable(data === "monthly_limit" ? 429 : 503);
    signal?.throwIfAborted();
  };
}
