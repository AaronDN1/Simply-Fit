import { getSupabaseAdmin } from "@/lib/supabase/server";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "@/lib/supabase/config";

export const runtime = "nodejs";

/** Readiness checks the first-party dependencies needed to sign in and save data. */
export async function GET() {
  const admin = getSupabaseAdmin();
  let ok = false;
  if (admin && SUPABASE_URL && SUPABASE_ANON_KEY) {
    try {
      const signal = AbortSignal.timeout(3_000);
      const [auth, schema] = await Promise.all([
        fetch(new URL("/auth/v1/health", SUPABASE_URL), { headers: { apikey: SUPABASE_ANON_KEY }, signal, cache: "no-store" }),
        admin.from("ai_provider_days").select("day", { head: true }).limit(1).abortSignal(signal),
      ]);
      ok = auth.ok && !schema.error;
    } catch {
      // Monitoring only needs readiness status, never connection details.
    }
  }
  return Response.json({ ok }, { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
