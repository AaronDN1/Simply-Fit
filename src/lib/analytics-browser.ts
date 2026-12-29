import { readImpersonation } from "./impersonation";
import { ANALYTICS_CHOICE_COOKIE, readAnalyticsChoice, type AnalyticsChoice, type AnalyticsEvent } from "./analytics-consent";

const CHOICE_CHANGED = "sf:analytics-choice";
const LEGACY_STORAGE = /^(?:ph_[\w-]+_(?:posthog(?:$|[$_])|(?:window_id|primary_window_exists)$)|__ph_opt_in_out_[\w-]+$)/;
type PostHogClient = typeof import("posthog-js").default;

let posthog: PostHogClient | null = null;
let posthogImport: Promise<PostHogClient> | null = null;
let browserAnalyticsEnabled = false;
let syncVersion = 0;

type BrowserAnalyticsConfig = { token: string; host: "https://us.i.posthog.com" | "https://eu.i.posthog.com" };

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

function safePageUrl(value: string) {
  try {
    const url = new URL(value, window.location.origin);
    return `${url.origin}${url.pathname}`;
  } catch {
    return window.location.origin;
  }
}

function isBrowserAnalyticsConfig(value: unknown): value is BrowserAnalyticsConfig {
  if (!value || typeof value !== "object") return false;
  const config = value as Record<string, unknown>;
  return typeof config.token === "string" && config.token.startsWith("phc_") &&
    (config.host === "https://us.i.posthog.com" || config.host === "https://eu.i.posthog.com");
}

async function loadPostHog() {
  posthogImport ??= import("posthog-js").then(({ default: client }) => client);
  return posthogImport;
}

export function stopBrowserAnalytics() {
  ++syncVersion;
  browserAnalyticsEnabled = false;
  posthog?.opt_out_capturing();
  clearLegacyAnalyticsStorage();
}

/** Reconcile the SDK with the cookie choice and the server's account/age eligibility decision. */
export async function syncBrowserAnalytics() {
  const version = ++syncVersion;
  if (readImpersonation() || browserAnalyticsChoice() !== "all") {
    stopBrowserAnalytics();
    return;
  }

  try {
    const response = await fetch("/api/analytics/config", { cache: "no-store", credentials: "same-origin" });
    if (version !== syncVersion || browserAnalyticsChoice() !== "all") return;
    if (!response.ok || response.status === 204) {
      stopBrowserAnalytics();
      return;
    }
    const config: unknown = await response.json();
    if (!isBrowserAnalyticsConfig(config)) {
      stopBrowserAnalytics();
      return;
    }

    const client = posthog ??= await loadPostHog();
    if (version !== syncVersion || browserAnalyticsChoice() !== "all") return;
    if (!browserAnalyticsEnabled) {
      if (!client.__loaded) {
        client.init(config.token, {
          api_host: config.host,
          defaults: "2026-08-30",
          autocapture: false,
          capture_pageview: false,
          capture_pageleave: false,
          capture_exceptions: false,
          capture_heatmaps: false,
          capture_performance: false,
          disable_session_recording: true,
          disable_surveys: true,
          advanced_disable_feature_flags: true,
          advanced_disable_feature_flags_on_first_load: true,
          person_profiles: "never",
          persistence: "localStorage",
          opt_out_capturing_by_default: true,
          opt_out_persistence_by_default: true,
          mask_all_text: true,
          mask_all_element_attributes: true,
          property_blacklist: ["$ip", "$geoip_city_name", "$geoip_country_name"],
        });
      }
      client.opt_in_capturing({ captureEventName: false });
      browserAnalyticsEnabled = true;
      captureBrowserPageview(window.location.href);
    }
  } catch {
    if (version === syncVersion) stopBrowserAnalytics();
  }
}

/** Page URLs are stripped of query strings and hashes before leaving the browser. */
export function captureBrowserPageview(url: string) {
  if (readImpersonation() || !browserAnalyticsEnabled || !posthog || browserAnalyticsChoice() !== "all") return;
  posthog.capture("$pageview", {
    $current_url: safePageUrl(url),
    $referrer: document.referrer ? safePageUrl(document.referrer) : undefined,
    $process_person_profile: false,
    $geoip_disable: true,
  });
}

/** The server checks account eligibility. No feature waits on analytics. */
export function captureAnalytics(event: AnalyticsEvent) {
  try {
    if (readImpersonation() || browserAnalyticsChoice() !== "all") return;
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
  stopBrowserAnalytics();
  try {
    document.cookie = `${ANALYTICS_CHOICE_COOKIE}=; Path=/; Max-Age=0`;
    window.dispatchEvent(new Event(CHOICE_CHANGED));
  } catch {
    // Account deletion must finish even when browser storage is unavailable.
  }
  clearLegacyAnalyticsStorage();
}
