import { after } from "next/server";
import { isAnalyticsEvent } from "@/lib/analytics-consent";
import { canCaptureAnalytics, postHogConfig } from "@/lib/analytics-server";
import { isCrossSiteWrite } from "@/lib/origin";

/** Accept only event names. Age and account status are checked locally and never leave Simply Fit. */
export async function POST(req: Request) {
  const ignored = new Response(null, { status: 204 });
  try {
    const config = postHogConfig();
    if (!config || isCrossSiteWrite(req)) return ignored;
    const event = await req.text();
    if (!isAnalyticsEvent(event)) return ignored;
    if (!(await canCaptureAnalytics(req))) return ignored;

    after(async () => {
      try {
        await fetch(`${config.host}/i/v0/e/`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            api_key: config.token,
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
