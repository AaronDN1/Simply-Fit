import { NextResponse } from "next/server";
import { listStripeWebhookIssues, requireAdmin } from "@/lib/admin-server";
import { auditedAdminAction } from "@/lib/admin-audit";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const gate = await requireAdmin(req);
  if ("error" in gate) return gate.error;
  const limit = Math.min(100, Math.max(1, Number(new URL(req.url).searchParams.get("limit") ?? 30) || 30));
  try {
    const rows = await auditedAdminAction(gate.admin, gate.user, "list_webhook_issues", null, { limit }, () =>
      listStripeWebhookIssues(gate.admin, limit),
    );
    return NextResponse.json({ rows });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Couldn't load webhook events." }, { status: 500 });
  }
}