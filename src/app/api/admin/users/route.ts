import { NextResponse } from "next/server";
import { listHostedUsers, requireAdmin } from "@/lib/admin-server";
import { auditedAdminAction } from "@/lib/admin-audit";

export async function GET(req: Request) {
  const gate = await requireAdmin(req);
  if ("error" in gate) return gate.error;
  const url = new URL(req.url);
  const q = url.searchParams.get("q") ?? "";
  const offset = Math.max(0, Number(url.searchParams.get("offset") ?? 0) || 0);
  try {
    const directory = await auditedAdminAction(gate.admin, gate.user, "list_users", null, { query: q, offset }, () => listHostedUsers(gate.admin, q, offset));
    return NextResponse.json(directory);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Couldn't load accounts." }, { status: 500 });
  }
}
