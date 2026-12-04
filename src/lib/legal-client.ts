"use client";

import { LEGAL_DOCS, PENDING_LEGAL_COOKIE, pendingLegalNow, type PendingLegal, type RequiredLegal } from "./legal";

/** Asks the server which document versions are required. Null when it can't be reached. */
export async function fetchRequiredLegal(): Promise<RequiredLegal | null> {
  try {
    const res = await fetch("/api/legal/required", { cache: "no-store" });
    if (!res.ok) return null;
    const body = (await res.json()) as Record<string, unknown>;
    const out = {} as RequiredLegal;
    for (const doc of LEGAL_DOCS) {
      const v = body[doc];
      if (v !== null && typeof v !== "string") return null;
      out[doc] = v;
    }
    return out;
  } catch {
    return null;
  }
}

/** What the person is agreeing to right now, at the versions the server requires. */
export async function currentPendingLegal(): Promise<PendingLegal | null> {
  const required = await fetchRequiredLegal();
  return required ? pendingLegalNow(required) : null;
}

/** Google leaves the site and comes back, so the signup acceptance rides in a short-lived cookie. */
export function stashPendingLegal(pending: PendingLegal | null) {
  if (!pending) return;
  document.cookie = `${PENDING_LEGAL_COOKIE}=${encodeURIComponent(JSON.stringify(pending))}; Max-Age=3600; Path=/; SameSite=Lax`;
}
