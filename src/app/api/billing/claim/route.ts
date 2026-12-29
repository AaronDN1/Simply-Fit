import { actionLimit } from "@/lib/action-limit";
import { NextResponse } from "next/server";
import { isCrossSiteWrite } from "@/lib/origin";
import { getRequestUser, getSupabaseAdmin } from "@/lib/supabase/server";
import { claimCustomerForUser, getStripe } from "@/lib/stripe-server";
import { claimCheckout, readBillingAccount, releaseCheckout } from "@/lib/billing-store";
import { safeError } from "@/lib/safe-log";

export const maxDuration = 60;

export async function POST(req: Request) {
  if (isCrossSiteWrite(req)) return NextResponse.json({ error: "Request blocked." }, { status: 403 });
  const auth = await getRequestUser(req);
  const admin = getSupabaseAdmin();
  if (!auth.user || !getStripe() || !admin) return NextResponse.json({ attached: false });
  const limited = await actionLimit(admin, auth.user.id, "claim");
  if (limited) return limited;
  const userId = auth.user.id;
  const lease = crypto.randomUUID();
  let claimed = false;
  try {
    claimed = await claimCheckout(admin, userId, lease);
    if (!claimed) return NextResponse.json({ attached: false });
    const account = await readBillingAccount(admin, userId);
    if (account.disabledAt || account.deletionState) return NextResponse.json({ attached: false });
    const attached = await claimCustomerForUser(userId, auth.user.email ?? "");
    return NextResponse.json({ attached });
  } catch (error) {
    safeError("billing claim", error);
    return NextResponse.json({ attached: false }, { status: 503 });
  } finally {
    if (claimed) await releaseCheckout(admin, userId, lease).catch((error: unknown) => safeError("billing claim lease", error));
  }
}
