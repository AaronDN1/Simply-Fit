import { after } from "next/server";
import { isAnalyticsEvent, readAnalyticsChoice } from "@/lib/analytics-consent";
import { ADULT_AGE, MAX_AGE } from "@/lib/legal";
import { isCrossSiteWrite } from "@/lib/origin";
import { getSupabaseServer } from "@/lib/supabase/server";

/** Accept only event names. Age and account status are checked locally and never leave Simply Fit. */
export async function POST(req: Request) {
  const ignored = new Response(null, { status: 204 });
  try {
    const token = (process.env.POSTHOG_PROJECT_TOKEN ?? process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN)?.trim();
    const host = (process.env.POSTHOG_HOST ?? process.env.NEXT_PUBLIC_POSTHOG_HOST ?? "https://us.i.posthog.com").trim().replace(/\/$/, "");
    if (!token || (host !== "https://us.i.posthog.com" && host !== "https://eu.i.posthog.com")) return ignored;
    if (readAnalyticsChoice(req.headers.get("cookie") ?? "") !== "all" || isCrossSiteWrite(req)) return ignored;
    const event = await req.text();
    if (!isAnalyticsEvent(event)) return ignored;

    const supabase = await getSupabaseServer();
    if (!supabase) return ignored;
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return ignored;
    const [profile, billing] = await Promise.all([
      supabase.from("profiles").select("age:intake->age,body_confirmed:intake->bodyConfirmed,onboarded_at").eq("id", user.id).maybeSingle(),
      supabase.from("billing_accounts").select("disabled_at,deletion_state").eq("user_id", user.id).maybeSingle(),
    ]);
    if (profile.error || billing.error || billing.data?.disabled_at || billing.data?.deletion_state) return ignored;
    const age = profile.data?.age;
    if (!profile.data?.onboarded_at || profile.data.body_confirmed !== true ||
      typeof age !== "number" || !Number.isInteger(age) || age < ADULT_AGE || age > MAX_AGE) return ignored;

    after(async () => {
      try {
        await fetch(`${host}/i/v0/e/`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            api_key: token,
            event,
            distinct_id: crypto.randomUUID(),
            properties: { $process_person_profile: false, $geoip_disable: true },
          }),
          signal: AbortSignal.timeout(2_000),
          redirect: "error",
        });
      } catch {
        // Drop failed events without retrying or affecting product requests.
      }
    });
  } catch {
    // An unavailable eligibility check keeps analytics off.
  }
  return ignored;
}
