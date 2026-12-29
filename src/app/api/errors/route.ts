import { actionLimit } from "@/lib/action-limit";
import { isCrossSiteWrite } from "@/lib/origin";
import { safeError } from "@/lib/safe-log";
import { getRequestUser, getSupabaseAdmin } from "@/lib/supabase/server";

// Only a fixed signal leaves the browser. No page URLs, account details or error strings.
export async function POST(req: Request) {
  const ignored = new Response(null, { status: 204 });
  if (isCrossSiteWrite(req)) return ignored;
  const { user } = await getRequestUser(req);
  const admin = getSupabaseAdmin();
  if (!user || !admin || await actionLimit(admin, user.id, "ui_error")) return ignored;
  safeError("browser render", { code: "render_failed" });
  return ignored;
}
