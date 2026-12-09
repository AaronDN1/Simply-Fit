import { ANALYTICS_CHOICE_COOKIE, readAnalyticsChoice, type AnalyticsChoice, type AnalyticsEvent } from "./analytics-consent";

const CHOICE_CHANGED = "sf:analytics-choice";
const LEGACY_STORAGE = /^(?:ph_[\w-]+_(?:posthog(?:$|[$_])|(?:window_id|primary_window_exists)$)|__ph_opt_in_out_[\w-]+$)/;

export function browserAnalyticsChoice() {
  return readAnalyticsChoice(document.cookie);
}

export function saveAnalyticsChoice(choice: AnalyticsChoice) {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${ANALYTICS_CHOICE_COOKIE}=${choice}; Path=/; Max-Age=15552000; SameSite=Lax${secure}`;
  window.dispatchEvent(new Event(CHOICE_CHANGED));
}

export function subscribeToAnalyticsChoice(onChange: () => void) {
  window.addEventListener(CHOICE_CHANGED, onChange);
  window.addEventListener("focus", onChange);
  return () => {
    window.removeEventListener(CHOICE_CHANGED, onChange);
    window.removeEventListener("focus", onChange);
  };
}

/** The server checks account eligibility. No feature waits on analytics. */
export function captureAnalytics(event: AnalyticsEvent) {
  try {
    if (browserAnalyticsChoice() !== "all") return;
    void fetch("/api/analytics", {
      method: "POST",
      body: event,
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Analytics is optional even when browser storage or fetch is unavailable.
  }
}

/** Purge browser storage left by the retired SDK without starting it. */
export function clearLegacyAnalyticsStorage() {
  try {
    for (const cookie of document.cookie.split(";")) {
      const key = cookie.trim().split("=", 1)[0];
      if (!LEGACY_STORAGE.test(key)) continue;
      document.cookie = `${key}=; Path=/; Max-Age=0`;
      if (location.hostname === "smplyfit.com" || location.hostname.endsWith(".smplyfit.com")) {
        document.cookie = `${key}=; Path=/; Domain=smplyfit.com; Max-Age=0`;
      }
    }
  } catch {
    // Storage exceptions can never prevent startup.
  }
  for (const name of ["localStorage", "sessionStorage"] as const) {
    try {
      const storage = window[name];
      for (let i = storage.length - 1; i >= 0; i--) {
        const key = storage.key(i);
        if (key && LEGACY_STORAGE.test(key)) storage.removeItem(key);
      }
    } catch {
      // Continue when this storage area is unavailable.
    }
  }
}

export function clearAnalyticsPreference() {
  try {
    document.cookie = `${ANALYTICS_CHOICE_COOKIE}=; Path=/; Max-Age=0`;
    window.dispatchEvent(new Event(CHOICE_CHANGED));
  } catch {
    // Account deletion must finish even when browser storage is unavailable.
  }
  clearLegacyAnalyticsStorage();
}
