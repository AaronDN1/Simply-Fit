/**
 * Route tests for /api/admin/act. The admin gate (allowlist, MFA, origin) and the account operations are replaced.
 * The audit and payload checks run for real against a stand-in audit table.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  actAsUser: vi.fn(),
}));

vi.mock("@/lib/admin-server", () => ({
  requireAdmin: mocks.requireAdmin,
  actAsUser: mocks.actAsUser,
}));

import { POST } from "@/app/api/admin/act/route";

const ADMIN = { id: "admin-1", email: "admin@example.com" };
const TARGET = "user-9";
const DAILY = { date: "2026-12-04", steps: 8000, stepsSource: "manual", sleepHours: 7, sleepQuality: 4, weightKg: 80, readiness: null };

/** The audit table as the admin server sees it. */
function auditTable(opts: { insertFails?: boolean } = {}) {
  const inserts: Record<string, unknown>[] = [];
  const updates: Record<string, unknown>[] = [];
  const admin = {
    from: () => ({
      insert: (row: Record<string, unknown>) => {
        inserts.push(row);
        return {
          select: () => ({
            single: async () => (opts.insertFails ? { data: null, error: { message: "down" } } : { data: { id: "audit-1" }, error: null }),
          }),
        };
      },
      update: (patch: Record<string, unknown>) => ({
        eq: async () => {
          updates.push(patch);
          return { error: null };
        },
      }),
    }),
  };
  return { admin, inserts, updates };
}

function request(body: unknown) {
  return new Request("https://app.example/api/admin/act", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}

let table: ReturnType<typeof auditTable>;

beforeEach(() => {
  vi.resetAllMocks();
  table = auditTable();
  mocks.requireAdmin.mockImplementation(async () => ({ admin: table.admin, user: ADMIN }));
  mocks.actAsUser.mockResolvedValue({ ok: true });
});

describe("admin act route", () => {
  it("writes a pending audit row, performs the action, and marks it completed", async () => {
    const res = await POST(request({ userId: TARGET, op: "upsertDaily", payload: DAILY }));
    expect(res.status).toBe(200);
    expect(mocks.actAsUser).toHaveBeenCalledWith(table.admin, TARGET, "upsertDaily", DAILY);
    expect(table.inserts[0]).toMatchObject({ action: "act:upsertDaily", target_user_id: TARGET, status: "pending", actor_id: ADMIN.id });
    expect(table.updates[0]).toMatchObject({ status: "completed" });
  });

  it("refuses an invalid payload before anything is written", async () => {
    const res = await POST(request({ userId: TARGET, op: "upsertDaily", payload: { ...DAILY, sleepHours: 99 } }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("upsertDaily data: sleepHours");
    expect(mocks.actAsUser).not.toHaveBeenCalled();
    expect(table.inserts).toHaveLength(0);
  });

  it("refuses an unknown operation with the same message as before", async () => {
    const res = await POST(request({ userId: TARGET, op: "dropEverything" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Unknown admin action.");
    expect(mocks.actAsUser).not.toHaveBeenCalled();
  });

  it("does not run the action when the audit row cannot be written, and says so", async () => {
    table = auditTable({ insertFails: true });
    mocks.requireAdmin.mockImplementation(async () => ({ admin: table.admin, user: ADMIN }));
    const res = await POST(request({ userId: TARGET, op: "clearAll" }));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("Couldn't record this admin action, so nothing was changed.");
    expect(mocks.actAsUser).not.toHaveBeenCalled();
  });

  it("records a failed action as failed and returns the reason", async () => {
    mocks.actAsUser.mockRejectedValue(new Error("No account with that id."));
    const res = await POST(request({ userId: TARGET, op: "deleteFood", payload: { id: "f1" } }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("No account with that id.");
    expect(table.updates[0]).toMatchObject({ status: "failed", outcome_error: "No account with that id." });
  });

  it("refuses to act on the admin's own account", async () => {
    const res = await POST(request({ userId: ADMIN.id, op: "load" }));
    expect(res.status).toBe(400);
    expect(mocks.actAsUser).not.toHaveBeenCalled();
  });

  it("returns the gate's refusal unchanged when the caller is not an admin", async () => {
    const { NextResponse } = await import("next/server");
    mocks.requireAdmin.mockResolvedValue({ error: NextResponse.json({ error: "Not allowed." }, { status: 403 }) });
    const res = await POST(request({ userId: TARGET, op: "load" }));
    expect(res.status).toBe(403);
    expect(mocks.actAsUser).not.toHaveBeenCalled();
  });
});
