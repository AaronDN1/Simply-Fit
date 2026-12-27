import { beforeEach, describe, expect, it, vi } from "vitest";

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