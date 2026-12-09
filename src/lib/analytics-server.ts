import "server-only";
import { readAnalyticsChoice } from "./analytics-consent";
import { ADULT_AGE, MAX_AGE } from "./legal";
import { getSupabaseServer } from "./supabase/server";

export function postHogConfig() {
  const token = (process.env.POSTHOG_PROJECT_TOKEN ?? process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN)?.trim();
  const host = (process.env.POSTHOG_HOST ?? process.env.NEXT_PUBLIC_POSTHOG_HOST ?? "https://us.i.posthog.com").trim().replace(/\/$/, "");
  if (!token || (host !== "https://us.i.posthog.com" && host !== "https://eu.i.posthog.com")) return null;
  return { token, host };
}

/** Analytics is limited to consenting, signed-in adults with an active account. */
export async function canCaptureAnalytics(req: Request) {
  if (readAnalyticsChoice(req.headers.get("cookie") ?? "") !== "all") return false;

  const supabase = await getSupabaseServer();
  if (!supabase) return false;
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return false;

  const [profile, billing] = await Promise.all([
    supabase.from("profiles").select("age:intake->age,body_confirmed:intake->bodyConfirmed,onboarded_at").eq("id", user.id).maybeSingle(),
    supabase.from("billing_accounts").select("disabled_at,deletion_state").eq("user_id", user.id).maybeSingle(),
  ]);
  if (profile.error || billing.error || billing.data?.disabled_at || billing.data?.deletion_state) return false;

  const age = profile.data?.age;
  return profile.data?.onboarded_at != null && profile.data.body_confirmed === true &&
    typeof age === "number" && Number.isInteger(age) && age >= ADULT_AGE && age <= MAX_AGE;
}
