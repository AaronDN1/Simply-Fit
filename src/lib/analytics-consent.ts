export const ANALYTICS_CHOICE_COOKIE = "sf_analytics_choice";

export type AnalyticsChoice = "all" | "essentials";

export type AnalyticsEvent = "onboarding_completed" | "checkout_started";

export function isAnalyticsEvent(value: string): value is AnalyticsEvent {
  return value === "onboarding_completed" || value === "checkout_started";
}

export function readAnalyticsChoice(cookies: string): AnalyticsChoice | null {
  const prefix = `${ANALYTICS_CHOICE_COOKIE}=`;
  for (const entry of cookies.split(";")) {
    const cookie = entry.trim();
    if (cookie.startsWith(prefix)) {
      const value = cookie.slice(prefix.length);
      return value === "all" || value === "essentials" ? value : null;
    }
  }
  return null;
}
