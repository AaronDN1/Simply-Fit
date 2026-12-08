import { NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { collectPages } from "@/lib/account-export";
import { profileFromRow, toCardio, toDaily, toFood, toWorkout } from "@/lib/data/rows";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "@/lib/supabase/config";
import { getRequestUser } from "@/lib/supabase/server";

export const runtime = "nodejs";

type Row = Record<string, unknown>;

async function readTable(supabase: SupabaseClient, userId: string, table: string, columns: string[]) {
  return collectPages(async (from, to) => {
    let query = supabase.from(table).select("*").eq("user_id", userId);
    for (const column of columns) query = query.order(column, { ascending: true });
    const res = await query.range(from, to);
    if (res.error) throw new Error(res.error.message);
    return (res.data ?? []) as Row[];
  });
}

/** Full account file. The signed-in role reads its own rows, so this is not limited to the dashboard's one-year window. */
export async function GET(req: Request) {
  const auth = await getRequestUser(req);
  if (!auth.configured) return NextResponse.json({ error: "Not available in local demo mode." }, { status: 400 });
  if (!auth.user || !auth.token) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${auth.token}` } },
  });
  const uid = auth.user.id;
  const [profileRes, billingRes, consentRes, historyRes] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", uid).maybeSingle(),
    supabase.from("billing_accounts").select("*").eq("user_id", uid).maybeSingle(),
    supabase.from("account_consents").select("accepted_at, version").eq("user_id", uid).maybeSingle(),
    supabase.from("consent_history").select("document, version, accepted_at, source").eq("user_id", uid).order("accepted_at", { ascending: false }).limit(500),
  ]);
  if (profileRes.error || billingRes.error || consentRes.error || historyRes.error) {
    return NextResponse.json({ error: "The export could not be read. Please try again." }, { status: 503 });
  }
  if (!profileRes.data) return NextResponse.json({ error: "No profile to export." }, { status: 404 });

  try {
    const [foods, cardio, daily, workouts] = await Promise.all([
      readTable(supabase, uid, "food_entries", ["created_at", "id"]),
      readTable(supabase, uid, "cardio_entries", ["created_at", "id"]),
      readTable(supabase, uid, "daily_logs", ["date"]),
      readTable(supabase, uid, "workout_logs", ["date", "id"]),
    ]);
    return NextResponse.json({
      exportedAt: new Date().toISOString(),
      complete: foods.complete && cardio.complete && daily.complete && workouts.complete,
      profile: profileFromRow(
        profileRes.data as Row,
        { id: uid, email: auth.user.email ?? "" },
        (billingRes.data as Row | null) ?? null,
        consentRes.data,
        (historyRes.data ?? []) as Row[]
      ),
      consentHistory: historyRes.data ?? [],
      foods: foods.rows.map(toFood),
      cardio: cardio.rows.map(toCardio),
      daily: daily.rows.map(toDaily),
      workouts: workouts.rows.map(toWorkout),
    }, {
      headers: { "Cache-Control": "private, no-store", "Content-Disposition": 'attachment; filename="simply-fit-export.json"' },
    });
  } catch {
    return NextResponse.json({ error: "The export could not be read. Please try again." }, { status: 503 });
  }
}
