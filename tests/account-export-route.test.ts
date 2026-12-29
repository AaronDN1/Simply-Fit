import { beforeEach, describe, expect, it, vi } from "vitest";

const from = vi.hoisted(() => vi.fn());
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ from }) }));

vi.mock("@/lib/supabase/server", () => ({
  getRequestUser: vi.fn(),
  getSupabaseAdmin: vi.fn(),
}));

vi.mock("@/lib/billing-store", () => ({
  consumePlanUsage: vi.fn(),
}));

import { getRequestUser, getSupabaseAdmin } from "@/lib/supabase/server";
import { consumePlanUsage } from "@/lib/billing-store";
import { GET } from "@/app/api/account/export/route";

const user = vi.mocked(getRequestUser);
const admin = vi.mocked(getSupabaseAdmin);
const usage = vi.mocked(consumePlanUsage);

describe("GET /api/account/export", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    user.mockResolvedValue({ configured: true, user: { id: "u1", email: "a@b.com" } as never, token: "jwt" });
    admin.mockReturnValue({} as never);
    usage.mockResolvedValue("limited");
  });

  it("streams more than 6,000 items and 3 MiB without truncation", async () => {
    usage.mockResolvedValue("ok");
    from.mockImplementation((table: string) => ({
      select() { return this; },
      eq() { return this; },
      abortSignal() { return this; },
      order() { return this; },
      limit() { return { abortSignal: async () => ({ data: [] }) }; },
      maybeSingle: async () => ({ data: table === "profiles" ? { id: "u1" } : null }),
      range: async (start: number, end: number) => ({
        data: table === "food_entries" ? Array.from({ length: Math.min(end + 1, 6001) - start },
          (_, i) => ({ id: String(start + i), name: "a".repeat(550) })) : [],
      }),
    }));
    const result = await GET(new Request("https://app.example/api/account/export"));
    expect(result.status).toBe(200);
    const body = await result.json();
    expect(body.complete).toBe(true);
    expect(body.foods).toHaveLength(6001);
    expect(body.foods.at(-1).id).toBe("6000");
    expect(body.workouts).toEqual([]);
  });

  it("allows bearer-authenticated export even when marked cross-site", async () => {
    usage.mockResolvedValue("limited");
    const res = await GET(
      new Request("https://app.example/api/account/export", {
        headers: {
          authorization: "Bearer jwt",
          cookie: "s=1",
          "sec-fetch-site": "cross-site",
        },
      }),
    );
    expect(res.status).toBe(429);
    expect(usage).toHaveBeenCalled();
  });

  it("blocks cross-site cookie sessions before spending export quota", async () => {
    const res = await GET(
      new Request("https://app.example/api/account/export", {
        headers: { cookie: "s=1", "sec-fetch-site": "cross-site" },
      }),
    );
    expect(res.status).toBe(403);
    expect(usage).not.toHaveBeenCalled();
  });
});