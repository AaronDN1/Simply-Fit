import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  admin: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseAdmin: mocks.admin,
}));

import { GET } from "@/app/api/health/ready/route";

const TOKEN = "a".repeat(32);

function readyRequest(token?: string) {
  return new Request("https://app.example/api/health/ready", {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("READINESS_TOKEN", TOKEN);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://test.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("GET /api/health/ready", () => {
  it("returns 404 without a bearer token", async () => {
    const res = await GET(readyRequest());
    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toEqual({ ok: false });
  });

  it("returns 404 for a wrong or too-short token", async () => {
    expect((await GET(readyRequest("short"))).status).toBe(404);
    expect((await GET(readyRequest("b".repeat(32)))).status).toBe(404);
  });

  it("returns 503 when dependencies are not ready", async () => {
    mocks.admin.mockReturnValue({
      from: () => ({
        select: () => ({ limit: () => ({ abortSignal: async () => ({ error: { message: "down" } }) }) }),
      }),
      rpc: () => ({ abortSignal: async () => ({ error: null, data: "wrong" }) }),
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
    const res = await GET(readyRequest(TOKEN));
    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toEqual({ ok: false });
  });

  it("returns 200 when auth, schema, and budget probes succeed", async () => {
    mocks.admin.mockReturnValue({
      from: () => ({
        select: () => ({ limit: () => ({ abortSignal: async () => ({ error: null }) }) }),
      }),
      rpc: () => ({ abortSignal: async () => ({ error: null, data: "daily_limit" }) }),
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true }));
    const res = await GET(readyRequest(TOKEN));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true });
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });
});