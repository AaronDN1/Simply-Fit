/**
 * Two-step admin audit. The pending row is written before the action runs, and is marked completed or failed after.
 * If the pending row cannot be written, the action does not run. If the outcome cannot be recorded, the row stays
 * 'pending', which tells a reviewer the outcome is unknown.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { safeError } from "./safe-log";

/** Thrown when the audit row cannot be written. Nothing has changed when this is thrown. */
export class AuditError extends Error {
  constructor() {
    super("Couldn't record this admin action, so nothing was changed.");
    this.name = "AuditError";
  }
}

export interface AdminActor {
  id: string;
  email?: string | null;
}

export async function beginAdminAudit(
  admin: SupabaseClient,
  actor: AdminActor,
  action: string,
  targetUserId: string | null,
  detail: Record<string, unknown>
): Promise<string> {
  const { data, error } = await admin
    .from("admin_audit_log")
    .insert({
      actor_id: actor.id,
      actor_email: actor.email ?? null,
      action,
      target_user_id: targetUserId,
      detail,
      status: "pending",
    })
    .select("id")
    .single();
  if (error || !data) throw new AuditError();
  return String((data as { id: unknown }).id);
}

export async function finishAdminAudit(admin: SupabaseClient, id: string, outcome: { ok: true } | { ok: false; message: string }) {
  const { error } = await admin
    .from("admin_audit_log")
    .update({
      status: outcome.ok ? "completed" : "failed",
      outcome_error: outcome.ok ? null : outcome.message.slice(0, 300),
      finished_at: new Date().toISOString(),
    })
    .eq("id", id);
  // The row stays 'pending' if this fails, which is the signal a reviewer needs. Log it and move on.
  if (error) safeError("admin audit", new Error(`Couldn't mark audit ${id} finished: ${error.message}`));
}

/** Runs `run` between the pending and final audit rows. The original error is rethrown unchanged. */
export async function auditedAdminAction<T>(
  admin: SupabaseClient,
  actor: AdminActor,
  action: string,
  targetUserId: string | null,
  detail: Record<string, unknown>,
  run: () => Promise<T>
): Promise<T> {
  const id = await beginAdminAudit(admin, actor, action, targetUserId, detail);
  try {
    const result = await run();
    await finishAdminAudit(admin, id, { ok: true });
    return result;
  } catch (error) {
    await finishAdminAudit(admin, id, { ok: false, message: error instanceof Error ? error.message : "Unknown error" });
    throw error;
  }
}
