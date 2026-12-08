import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AuditError, auditedAdminAction, beginAdminAudit } from "@/lib/admin-audit";

/** A stand-in for the audit table: records inserts and updates, and can be told to fail either one. */
function fakeAudit(opts: { insertError?: string; updateError?: string } = {}) {
  const inserts: Record<string, unknown>[] = [];
  const updates: { patch: Record<string, unknown>; id: unknown }[] = [];
  const client = {
    from(table: string) {
      expect(table).toBe("admin_audit_log");
      return {
        insert(row: Record<string, unknown>) {
          inserts.push(row);
          return {
            select() {
              return {
                single: async () => (opts.insertError ? { data: null, error: { message: opts.insertError } } : { data: { id: "audit-1" }, error: null }),
              };
            },
          };
        },
        update(patch: Record<string, unknown>) {
          return {
            eq: async (_column: string, id: unknown) => {
              updates.push({ patch, id });
              return { error: opts.updateError ? { message: opts.updateError } : null };
            },
          };
        },
      };
    },
  } as unknown as SupabaseClient;
  return { client, inserts, updates };
}

const ACTOR = { id: "admin-1", email: "admin@example.com" };

describe("admin audit: the pending row comes first", () => {
  it("writes a pending row with the actor, action, target, and detail", async () => {
    const { client, inserts } = fakeAudit();
    const id = await beginAdminAudit(client, ACTOR, "act:upsertDaily", "user-9", { note: 1 });
    expect(id).toBe("audit-1");
    expect(inserts[0]).toMatchObject({ actor_id: "admin-1", actor_email: "admin@example.com", action: "act:upsertDaily", target_user_id: "user-9", status: "pending", detail: { note: 1 } });
  });

  it("marks the row completed after a successful action, and returns the action's result", async () => {
    const { client, inserts, updates } = fakeAudit();
    const run = vi.fn(async () => ({ ok: true }));
    const result = await auditedAdminAction(client, ACTOR, "act:load", "user-9", {}, run);
    expect(result).toEqual({ ok: true });
    expect(inserts[0].status).toBe("pending");
    expect(updates).toHaveLength(1);
    expect(updates[0].patch).toMatchObject({ status: "completed", outcome_error: null });
    expect(updates[0].id).toBe("audit-1");
  });

  it("marks the row failed, keeps the message, and rethrows the original error", async () => {
    const { client, updates } = fakeAudit();
    const original = new Error("Row is locked.");
    await expect(auditedAdminAction(client, ACTOR, "act:saveProfile", "user-9", {}, async () => Promise.reject(original))).rejects.toBe(original);
    expect(updates[0].patch).toMatchObject({ status: "failed", outcome_error: "Row is locked." });
  });

  it("truncates a long failure message so the audit row stays small", async () => {
    const { client, updates } = fakeAudit();
    await expect(auditedAdminAction(client, ACTOR, "act:x", null, {}, async () => Promise.reject(new Error("x".repeat(900))))).rejects.toThrow();
    expect(String(updates[0].patch.outcome_error)).toHaveLength(300);
  });
});

describe("admin audit: nothing changes if the audit cannot be written", () => {
  it("does not run the action when the pending row fails to write", async () => {
    const { client } = fakeAudit({ insertError: "permission denied" });
    const run = vi.fn(async () => "changed");
    await expect(auditedAdminAction(client, ACTOR, "act:clearAll", "user-9", {}, run)).rejects.toBeInstanceOf(AuditError);
    expect(run).not.toHaveBeenCalled();
  });

  it("keeps the action's result even if the final update fails, and leaves the row pending", async () => {
    const { client, updates } = fakeAudit({ updateError: "timeout" });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const result = await auditedAdminAction(client, ACTOR, "act:upsertFood", "user-9", {}, async () => "saved");
    expect(result).toBe("saved");
    expect(updates).toHaveLength(1);
    consoleError.mockRestore();
  });
});
