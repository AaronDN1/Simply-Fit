import { NextResponse } from "next/server";
import { reconcileHostedBilling, requireAdmin, writeAdminAudit } from "@/lib/admin-server";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const gate = await requireAdmin(req);
  if ("error" in gate) return gate.error;
  const offset = Math.max(0, Number(new URL(req.url).searchParams.get("offset") ?? 0) || 0);
  try {
    const report = await reconcileHostedBilling(gate.admin, offset);
    await writeAdminAudit(gate.admin, gate.user, "reconcile_billing", null, { offset, checked: report.checked, issues: report.rows.length });
    return NextResponse.json(report);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Couldn't check billing." }, { status: 500 });
  }
}
