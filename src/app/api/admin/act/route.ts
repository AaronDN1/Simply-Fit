import { NextResponse } from "next/server";
import { z } from "zod";
import { actAsUser, requireAdmin } from "@/lib/admin-server";
import { AuditError, auditedAdminAction } from "@/lib/admin-audit";
import { parseActPayload } from "@/lib/admin-payloads";

const Body = z.object({
  userId: z.string().min(1).max(64),
  op: z.string().min(1).max(40),
  payload: z.unknown().optional(),
});

/** Reads and writes one account for an allowlisted admin. The account is not notified. */
export async function POST(req: Request) {
  const gate = await requireAdmin(req);
  if ("error" in gate) return gate.error;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Missing account or action." }, { status: 400 });
  const { userId, op } = parsed.data;
  if (userId === gate.user.id) return NextResponse.json({ error: "Sign in as yourself instead of impersonating your own account." }, { status: 400 });

  // Validate before anything is written, including the audit row. A bad payload is refused, not partly applied.
  const checked = parseActPayload(op, parsed.data.payload);
  if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });

  try {
    // The pending audit row is written first. If it cannot be written, the action does not run (AuditError).
    const result = await auditedAdminAction(gate.admin, gate.user, `act:${op}`, userId, {}, () => actAsUser(gate.admin, userId, op, checked.payload));
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof AuditError) return NextResponse.json({ error: e.message }, { status: 500 });
    return NextResponse.json({ error: e instanceof Error ? e.message : "Couldn't act as that account." }, { status: 400 });
  }
}
