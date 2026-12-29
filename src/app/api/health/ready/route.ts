import { createHash, timingSafeEqual } from "node:crypto";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "@/lib/supabase/config";

export const runtime = "nodejs";

/** Readiness checks first-party dependencies for the authenticated monitor. */
export async function GET(req: Request) {
  const noCache = { "Cache-Control": "no-store" };
  const token = process.env.READINESS_TOKEN?.trim();
  const provided = req.headers.get("authorization");
  const digest = (value: string) => createHash("sha256").update(value).digest();
  if (!token || token.length < 32 || !provided || !timingSafeEqual(digest(provided), digest(`Bearer ${token}`))) {
    return Response.json({ ok: false }, { status: 404, headers: noCache });
  }
  const admin = getSupabaseAdmin();
  let ok = false;
  if (admin && SUPABASE_URL && SUPABASE_ANON_KEY) {
    try {
      const signal = AbortSignal.timeout(3_000);
      const [auth, schema, budget, access] = await Promise.all([
        fetch(new URL("/auth/v1/health", SUPABASE_URL), { headers: { apikey: SUPABASE_ANON_KEY }, signal, cache: "no-store" }),
        admin.from("billing_accounts").select("deletion_state", { head: true }).limit(1).abortSignal(signal),
        admin.rpc("reserve_ai_provider_for_user", {
          p_user: "00000000-0000-0000-0000-000000000000", p_period: "", p_units: 0, p_monthly_limit: 0, p_daily_limit: 0,
        }).abortSignal(signal),
        admin.rpc("account_enabled").abortSignal(signal),
      ]);
      ok = !access.error && auth.ok && !schema.error && !budget.error && budget.data === "daily_limit";
    } catch {
      // Monitoring only needs readiness status, never connection details.
    }
  }
  return Response.json({ ok }, { status: ok ? 200 : 503, headers: noCache });
}
