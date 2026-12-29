import "server-only";
import { consumePlanUsage } from "./billing-store";
import type { SupabaseClient } from "@supabase/supabase-js";

const limits = { checkout: 10, choose: 10, claim: 5, portal: 10, consent: 10, delete: 5, ui_error: 1 };

export async function actionLimit(admin: SupabaseClient, id: string, action: keyof typeof limits) {
  const period = String(Math.floor(Date.now() / 300_000));
  const status = await consumePlanUsage(admin, id, [
    { bucket: "action_" + action, period, amount: 1, limit: limits[action] },
  ]);
  if (status === "ok") return null;
  if (status === "limited") return Response.json({ error: "Please wait up to five minutes before trying again." },
    { status: 429, headers: { "Retry-After": "300", "Cache-Control": "no-store" } });
  return Response.json({ error: "Account checks are temporarily unavailable." }, { status: 503 });
}
