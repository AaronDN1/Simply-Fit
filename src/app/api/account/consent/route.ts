import { NextResponse } from "next/server";
import { recordConsent } from "@/lib/billing-store";
import { getRequestUser, getSupabaseAdmin } from "@/lib/supabase/server";

/** Records acceptance of the current terms. The version is chosen here, not by the caller. */
export async function POST(req: Request) {
  const auth = await getRequestUser(req);
  if (!auth.configured) return NextResponse.json({ error: "Agreements are saved with the hosted account." }, { status: 400 });
  if (!auth.user) return NextResponse.json({ error: "Sign in again to accept the terms." }, { status: 401 });
  const admin = getSupabaseAdmin();
  if (!admin) return NextResponse.json({ error: "Agreements aren't configured on this server yet." }, { status: 501 });
  try {
    await recordConsent(admin, auth.user.id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Couldn't save your agreement." }, { status: 500 });
  }
}
