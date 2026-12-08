/**
 * Health import route. The database client is replaced by a stand-in, so these tests check what the route writes.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  existing: [] as Record<string, unknown>[],
  upserts: [] as { table: string; rows: Record<string, unknown>[] }[],
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: (table: string) => ({
      select: () => ({
        in: async () => ({ data: state.existing, error: null }),
        eq: () => ({ single: async () => ({ data: { settings: {} }, error: null }) }),
      }),
      upsert: async (rows: Record<string, unknown>[]) => {
        state.upserts.push({ table, rows });
        return { error: null };
      },
      update: () => ({ eq: async () => ({ error: null }) }),
    }),
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  getRequestUser: async () => ({ configured: true, user: { id: "user-1" }, token: "token" }),
}));

vi.mock("@/lib/supabase/config", () => ({ SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_ANON_KEY: "anon" }));

import { POST } from "@/app/api/health/ingest/route";

function request(body: unknown) {
  return new Request("http://127.0.0.1:3000/api/health/ingest", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer token" },
    body: JSON.stringify(body),
  });
}

function dailyRows() {
  return state.upserts.find((u) => u.table === "daily_logs")?.rows ?? [];
}

beforeEach(() => {
  state.existing = [];
  state.upserts = [];
});

describe("health import keeps manual weights", () => {
  it("writes a weight and its source for a day with no weight stored", async () => {
    const res = await POST(request({ platform: "apple_health", days: [{ date: "2026-12-01", weightKg: 79.456 }] }));
    expect(res.status).toBe(200);
    expect(dailyRows()[0]).toMatchObject({ date: "2026-12-01", weight_kg: 79.46, weight_source: "apple_health" });
  });

  it("does not write the weight over a manual entry, but still writes the other fields", async () => {
    state.existing = [{ date: "2026-12-01", weight_kg: 80, weight_source: "manual" }];
    const res = await POST(request({ platform: "apple_health", days: [{ date: "2026-12-01", weightKg: 70, steps: 6000 }] }));
    expect(res.status).toBe(200);
    const row = dailyRows()[0];
    expect(row).not.toHaveProperty("weight_kg");
    expect(row).not.toHaveProperty("weight_source");
    expect(row).toMatchObject({ steps: 6000, steps_source: "apple_health" });
  });

  it("does not write the weight over a stored weight with no source", async () => {
    state.existing = [{ date: "2026-12-01", weight_kg: 80, weight_source: null }];
    await POST(request({ platform: "health_connect", days: [{ date: "2026-12-01", weightKg: 70 }] }));
    expect(dailyRows()[0]).not.toHaveProperty("weight_kg");
  });

  it("updates a weight that came from a health app", async () => {
    state.existing = [{ date: "2026-12-01", weight_kg: 80, weight_source: "health_connect" }];
    await POST(request({ platform: "apple_health", days: [{ date: "2026-12-01", weightKg: 79 }] }));
    expect(dailyRows()[0]).toMatchObject({ weight_kg: 79, weight_source: "apple_health" });
  });

  it("only protects the days that have a manual weight", async () => {
    state.existing = [{ date: "2026-12-01", weight_kg: 80, weight_source: "manual" }];
    await POST(
      request({
        platform: "apple_health",
        days: [
          { date: "2026-12-01", weightKg: 70 },
          { date: "2026-12-02", weightKg: 71 },
        ],
      })
    );
    const [protectedDay, freeDay] = dailyRows();
    expect(protectedDay).not.toHaveProperty("weight_kg");
    expect(freeDay).toMatchObject({ date: "2026-12-02", weight_kg: 71, weight_source: "apple_health" });
  });
});
