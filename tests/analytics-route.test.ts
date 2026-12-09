import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/analytics/route";
import { GET as GET_CONFIG } from "@/app/api/analytics/config/route";
import { flushAfterTasks } from "./setup";

const { getSupabaseServer } = vi.hoisted(() => ({ getSupabaseServer: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ getSupabaseServer }));

const profile = vi.fn();
const billing = vi.fn();
const getUser = vi.fn();
const send = vi.fn();
const adult = { age: 18, body_confirmed: true, onboarded_at: "2026-12-08" };

function request(body = "onboarding_completed", cookie = "sf_analytics_choice=all", origin = "https://example.test") {
  return new Request("https://example.test/api/analytics", {
    method: "POST",
    headers: { cookie, origin, "user-agent": "Private browser details", "x-forwarded-for": "192.0.2.1" },
    body,
  });
}

function configRequest(cookie = "sf_analytics_choice=all") {
  return new Request("https://example.test/api/analytics/config", { headers: { cookie } });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("POSTHOG_PROJECT_TOKEN", "phc_test");
  vi.stubEnv("POSTHOG_HOST", "https://us.i.posthog.com");
  vi.stubGlobal("fetch", send);
  getUser.mockResolvedValue({ data: { user: { id: "account-uuid", email: "private@example.test" } }, error: null });
  profile.mockResolvedValue({ data: adult, error: null });
  billing.mockResolvedValue({ data: null, error: null });
  getSupabaseServer.mockResolvedValue({
    auth: { getUser },
    from: (table: string) => ({
      select: () => ({ eq: () => ({ maybeSingle: table === "profiles" ? profile : billing }) }),
    }),
  });
  send.mockResolvedValue(new Response(null, { status: 200 }));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("analytics delivery", () => {
  it("returns browser configuration only after the same consent and adult-account checks", async () => {
    const allowed = await GET_CONFIG(configRequest());
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get("cache-control")).toBe("private, no-store");
    expect(await allowed.json()).toEqual({ token: "phc_test", host: "https://us.i.posthog.com" });

    expect((await GET_CONFIG(configRequest("sf_analytics_choice=essentials"))).status).toBe(204);
    getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
    expect((await GET_CONFIG(configRequest())).status).toBe(204);
  });

  it("sends only deferred counts with independent IDs and person processing off", async () => {
    expect((await POST(request())).status).toBe(204);
    expect((await POST(request("checkout_started"))).status).toBe(204);
    expect(send).not.toHaveBeenCalled();
    await flushAfterTasks();
    expect(send).toHaveBeenCalledTimes(2);
    for (const [index, name] of ["onboarding_completed", "checkout_started"].entries()) {
      const [url, options] = send.mock.calls[index];
      expect(url).toBe("https://us.i.posthog.com/i/v0/e/");
      expect(options.headers).toEqual({ "Content-Type": "application/json" });
      expect(JSON.parse(options.body)).toEqual({
        api_key: "phc_test",
        event: name,
        distinct_id: expect.stringMatching(/^[a-f0-9-]{36}$/),
        properties: { $process_person_profile: false, $geoip_disable: true },
      });
    }
    expect(JSON.parse(send.mock.calls[0][1].body).distinct_id).not.toBe(JSON.parse(send.mock.calls[1][1].body).distinct_id);
  });

  it.each([
    request("onboarding_completed", ""),
    request("onboarding_completed", "sf_analytics_choice=essentials"),
    request("onboarding_completed", "sf_analytics_choice=all", "https://other.test"),
    request(JSON.stringify({ event: "checkout_started", email: "private@example.test", calories: 200 })),
    request("$ai_generation"),
  ])("ignores unconsented, cross-site, or non-allowlisted requests", async (input) => {
    expect((await POST(input)).status).toBe(204);
    await flushAfterTasks();
    expect(getSupabaseServer).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    null,
    { ...adult, age: 17 },
    { ...adult, age: null },
    { ...adult, age: "18" },
    { ...adult, age: 18.5 },
    { ...adult, body_confirmed: false },
    { ...adult, onboarded_at: null },
  ])("keeps analytics off without an eligible saved adult profile", async (data) => {
    profile.mockResolvedValue({ data, error: null });
    await POST(request());
    await flushAfterTasks();
    expect(send).not.toHaveBeenCalled();
  });

  it("keeps analytics off for signed-out users and accounts pending deletion", async () => {
    getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
    await POST(request());
    billing.mockResolvedValueOnce({ data: { deletion_state: "closing_billing" }, error: null });
    await POST(request());
    await flushAfterTasks();
    expect(send).not.toHaveBeenCalled();
  });

  it("ignores an eligibility outage and drops transport errors after the response", async () => {
    profile.mockRejectedValueOnce(new Error("database unavailable"));
    expect((await POST(request())).status).toBe(204);
    send.mockRejectedValueOnce(new Error("PostHog unavailable"));
    expect((await POST(request())).status).toBe(204);
    await flushAfterTasks();
    expect(send).toHaveBeenCalledOnce();
  });
});
