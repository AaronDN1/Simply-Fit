import { NextResponse } from "next/server";
import { isCrossSiteWrite } from "@/lib/origin";
import { currentRequiredDocs, readAcceptedLegal, recordConsent } from "@/lib/billing-store";
import { LEGAL_DOCS, legalStatus, PENDING_LEGAL_COOKIE, readPendingLegal, REQUIRED_LEGAL, type RequiredLegal } from "@/lib/legal";
import { getRequestUser, getSupabaseAdmin } from "@/lib/supabase/server";
import { safeError } from "@/lib/safe-log";

function cookieValue(req: Request, name: string) {
  const header = req.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}

function parseCookieJson(raw: string | null) {
  if (!raw) return null;
  try {
    return JSON.parse(decodeURIComponent(raw));
  } catch {
    return null;
  }
}

/**
 * Records acceptance only when the submitted versions are still the ones the server requires.
 *
 * source "gate": the person ticked the boxes on the agreement screen just now.
 * source "pending": the person ticked the boxes on the signup form. That acceptance rode through the confirmation email
 *   (user metadata) or the Google redirect (a short-lived cookie). It counts only if it names the versions required now.
 *   When it doesn't, we answer { accepted: false } and the app shows the agreement screen. Nothing is recorded.
 */
export async function POST(req: Request) {
  if (isCrossSiteWrite(req)) return NextResponse.json({ error: "Request blocked." }, { status: 403 });
  const auth = await getRequestUser(req);
  if (!auth.configured) return NextResponse.json({ error: "Agreements are saved with the hosted account." }, { status: 400 });
  if (!auth.user) return NextResponse.json({ error: "Sign in again to accept the terms." }, { status: 401 });
  const admin = getSupabaseAdmin();
  if (!admin) return NextResponse.json({ error: "Agreements aren't configured on this server yet." }, { status: 501 });

  const body = (await req.json().catch(() => null)) as { source?: unknown; versions?: Partial<RequiredLegal> } | null;
  const source = body?.source;
  if (source !== "pending" && source !== "gate") return NextResponse.json({ error: "Choose how to record the agreement." }, { status: 400 });
  const userId = auth.user.id;

  try {
    if (source === "gate") {
      const versions = body?.versions;
      if (!versions || LEGAL_DOCS.some((doc) => (versions[doc] ?? null) !== REQUIRED_LEGAL[doc])) {
        return NextResponse.json({ error: "The agreements changed. Review the current versions before accepting.", required: REQUIRED_LEGAL }, { status: 409 });
      }
      await recordConsent(admin, userId, currentRequiredDocs(), "gate");
      return NextResponse.json({ ok: true, accepted: true });
    }

    // Already current: nothing to do, and no duplicate history row.
    if (legalStatus(REQUIRED_LEGAL, await readAcceptedLegal(admin, userId)).state === "accepted") {
      return NextResponse.json({ ok: true, accepted: true });
    }

    const fromCookie = readPendingLegal(parseCookieJson(cookieValue(req, PENDING_LEGAL_COOKIE)), REQUIRED_LEGAL);
    const metadata = (auth.user.user_metadata ?? {}) as { legal_accepted?: unknown };
    const fromMetadata = readPendingLegal(metadata.legal_accepted, REQUIRED_LEGAL);
    const pending = fromCookie ?? fromMetadata;
    const origin = fromCookie ? "oauth" : "signup";

    let accepted = false;
    if (pending) {
      const docs = currentRequiredDocs();
      await recordConsent(admin, userId, { terms: docs.terms, privacy: docs.privacy }, origin, pending.at);
      accepted = legalStatus(REQUIRED_LEGAL, await readAcceptedLegal(admin, userId)).state === "accepted";
    }
    const res = NextResponse.json({ ok: true, accepted });
    // The cookie is single-use whether or not it was honored.
    if (cookieValue(req, PENDING_LEGAL_COOKIE)) res.cookies.set(PENDING_LEGAL_COOKIE, "", { path: "/", maxAge: 0 });
    return res;
  } catch (error) {
    safeError("agreement", error);
    return NextResponse.json({ error: "Couldn't save your agreement." }, { status: 500 });
  }
}
