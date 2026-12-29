import { NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { pageBounds } from "@/lib/account-export";
import { isCrossSiteCookieSession } from "@/lib/origin";
import { consumePlanUsage } from "@/lib/billing-store";
import { profileFromRow, toCardio, toDaily, toFood, toWorkout } from "@/lib/data/rows";
import { safeError } from "@/lib/safe-log";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "@/lib/supabase/config";
import { getRequestUser, getSupabaseAdmin } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const maxDuration = 60;

type Row = Record<string, unknown>;
const PAGE_SIZE = 500;
const SAFE_HEADERS = { "Cache-Control": "private, no-store" };

async function* readTable(supabase: SupabaseClient, userId: string, table: string, columns: string[], signal: AbortSignal) {
  for (let page = 0; ; page++) {
    const { from, to } = pageBounds(page, PAGE_SIZE);
    let query = supabase.from(table).select("*").eq("user_id", userId).abortSignal(signal);
    for (const column of columns) query = query.order(column, { ascending: true });
    const res = await query.range(from, to);
    if (res.error) throw res.error;
    const rows = (res.data ?? []) as Row[];
    if (rows.length) yield rows;
    if (rows.length < PAGE_SIZE) return;
  }
}

/** Full account file. The signed-in role reads its own rows, so this is not limited to the dashboard's one-year window. */
export async function GET(req: Request) {
  if (isCrossSiteCookieSession(req)) {
    return NextResponse.json({ error: "Request blocked." }, { status: 403, headers: SAFE_HEADERS });
  }
  const auth = await getRequestUser(req);
  if (!auth.configured) return NextResponse.json({ error: "Not available in local demo mode." }, { status: 400 });
  if (!auth.user || !auth.token) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const uid = auth.user.id;
  const email = auth.user.email ?? "";
  const admin = getSupabaseAdmin();
  const period = String(Math.floor(Date.now() / 300_000));
  const usage = admin ? await consumePlanUsage(admin, uid, [{ bucket: "account_export", period, amount: 1, limit: 3 }]) : "unconfigured";
  if (usage === "limited") {
    return NextResponse.json({ error: "Too many export requests. Please wait up to five minutes and retry." }, { status: 429, headers: { ...SAFE_HEADERS, "Retry-After": "300" } });
  }
  if (usage !== "ok") return NextResponse.json({ error: "Export is temporarily unavailable." }, { status: 503, headers: SAFE_HEADERS });

  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${auth.token}` } },
  });
  const signal = AbortSignal.any([req.signal, AbortSignal.timeout(50_000)]);
  const [profileRes, billingRes, consentRes, historyRes] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", uid).abortSignal(signal).maybeSingle(),
    supabase.from("billing_accounts").select("*").eq("user_id", uid).abortSignal(signal).maybeSingle(),
    supabase.from("account_consents").select("accepted_at, version").eq("user_id", uid).abortSignal(signal).maybeSingle(),
    supabase.from("consent_history").select("document, version, accepted_at, source").eq("user_id", uid).order("accepted_at", { ascending: false }).limit(200).abortSignal(signal),
  ]);
  const failure = profileRes.error || billingRes.error || consentRes.error || historyRes.error;
  if (failure) {
    safeError("export profile", failure);
    return NextResponse.json({ error: "The export could not be read. Please try again." }, { status: 503, headers: SAFE_HEADERS });
  }
  if (!profileRes.data) return NextResponse.json({ error: "No profile to export." }, { status: 404 });

  async function* chunks() {
    const initial = JSON.stringify({
      exportedAt: new Date().toISOString(),
      profile: profileFromRow(
        profileRes.data as Row,
        { id: uid, email },
        (billingRes.data as Row | null) ?? null,
        consentRes.data,
        (historyRes.data ?? []) as Row[]
      ),
    });
    yield initial.slice(0, -1);
    const tables = [
      { key: "consentHistory", table: "consent_history", order: ["accepted_at", "id"], map: ({ document, version, accepted_at, source }: Row) => ({ document, version, accepted_at, source }) },
      { key: "foods", table: "food_entries", order: ["created_at", "id"], map: toFood },
      { key: "cardio", table: "cardio_entries", order: ["created_at", "id"], map: toCardio },
      { key: "daily", table: "daily_logs", order: ["date"], map: toDaily },
      { key: "workouts", table: "workout_logs", order: ["date", "id"], map: toWorkout },
    ];
    for (const { key, table, order, map } of tables) {
      yield "," + JSON.stringify(key) + ":[";
      let first = true;
      for await (const rows of readTable(supabase, uid, table, order, signal)) {
        yield (first ? "" : ",") + rows.map((row) => JSON.stringify(map(row))).join(",");
        first = false;
      }
      yield "]";
    }
    yield ', "complete":true}';
  }

  // Backpressure limits server memory to one page. A failed read must abort the download.
  const iterator = chunks();
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async pull(controller) {
      try {
        const chunk = await iterator.next();
        if (chunk.done) controller.close();
        else controller.enqueue(encoder.encode(chunk.value));
      } catch {
        console.error("[account export] page read failed");
        controller.error(new Error("Incomplete export. Retry the download."));
      }
    },
    async cancel() { await iterator.return(undefined); },
  });
  return new Response(stream, {
    headers: { ...SAFE_HEADERS, "Content-Type": "application/json; charset=utf-8", "Content-Disposition": 'attachment; filename="simply-fit-export.json"' },
  });
}
