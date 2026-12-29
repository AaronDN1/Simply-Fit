import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { captureAnalytics, captureBrowserPageview, syncBrowserAnalytics } from "@/lib/analytics-browser";
import { linkGoogle, signOut } from "@/lib/auth";
import { writeImpersonation } from "@/lib/impersonation";

const sdk = vi.hoisted(() => ({ capture: vi.fn(), opt_out_capturing: vi.fn(), opt_in_capturing: vi.fn(), __loaded: true }));
vi.mock("posthog-js", () => ({ default: sdk }));
vi.mock("@/lib/supabase/client", () => ({ getSupabaseBrowser: () => null }));

beforeEach(() => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
  vi.stubGlobal("sessionStorage", storage);
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("window", { sessionStorage: storage, localStorage: storage, dispatchEvent: vi.fn(),
    location: { origin: "https://example.test", href: "https://example.test/today?private=1" } });
  vi.stubGlobal("document", { cookie: "sf_analytics_choice=all", referrer: "" });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ token: "phc_test", host: "https://us.i.posthog.com" })));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("stops pageviews at sign-out even when a new visitor opts in", async () => {
  await syncBrowserAnalytics();
  expect(sdk.capture).toHaveBeenCalledWith("$pageview", expect.objectContaining({ $current_url: "https://example.test/today" }));
  await signOut();
  expect(sdk.opt_out_capturing).toHaveBeenCalled();
  expect(document.cookie).toContain("Max-Age=0");
  document.cookie = "sf_analytics_choice=all";
  captureBrowserPageview("/settings");
  expect(sdk.capture).toHaveBeenCalledTimes(1);
});

it("suppresses analytics and Google linking while viewing another account", async () => {
  writeImpersonation({ id: "target", name: "Test", email: "test@example.test" });
  await syncBrowserAnalytics();
  captureAnalytics("onboarding_completed");
  expect(fetch).not.toHaveBeenCalled();
  await expect(linkGoogle()).rejects.toThrow("End impersonation");
});
