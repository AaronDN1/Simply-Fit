import type { Settings } from "./types";

/**
 * Each document has its own version, so changing one never re-prompts for the others.
 * The SERVER decides which versions are required (GET /api/legal/required). The browser never compares
 * against a version compiled into its own bundle, so a tab left open across a deploy cannot prompt by mistake.
 *
 * A document whose required version is null is not required yet. ai_health_data stays null until its text is
 * approved: bump versions together, once, right before launch.
 */
export type LegalDoc = "terms" | "privacy" | "ai_health_data";

export const LEGAL_DOCS: readonly LegalDoc[] = ["terms", "privacy", "ai_health_data"];

export type RequiredLegal = Record<LegalDoc, string | null>;

export const REQUIRED_LEGAL: RequiredLegal = {
  terms: "2026-12-07",
  privacy: "2026-12-07",
  ai_health_data: null,
};

/** Combined label kept on the older one-row-per-user table. */
export const LEGAL_VERSION = REQUIRED_LEGAL.terms as string;

/** Documents the person has accepted, by version. Filled from consent_history on load. */
export type AcceptedLegal = Partial<Record<LegalDoc, string>>;

export const MIN_AGE = 16;
export const MAX_AGE = 90;
export const ADULT_AGE = 18;

export const LEGAL_UPDATED = "December 7, 2026";

/** Support and the main public address for the app. There is no other contact channel. */
export const SUPPORT_EMAIL = "smplyfitsupport@gmail.com";

export type LegalStatus =
  /** The server hasn't said what is required yet. Never prompt in this state. */
  | { state: "loading" }
  | { state: "accepted" }
  | { state: "needed"; missing: LegalDoc[] };

/**
 * What the person still needs to accept. `required` is null while it is being fetched, which is "loading",
 * not "not accepted".
 */
export function legalStatus(required: RequiredLegal | null, accepted: AcceptedLegal | undefined): LegalStatus {
  if (!required) return { state: "loading" };
  const missing = LEGAL_DOCS.filter((doc) => {
    const need = required[doc];
    return need != null && accepted?.[doc] !== need;
  });
  return missing.length ? { state: "needed", missing } : { state: "accepted" };
}

export function legalFromSettings(legal: Settings["legal"] | undefined): AcceptedLegal {
  return legal?.documents ?? {};
}

export function isEligibleAge(age: unknown) {
  const n = typeof age === "number" ? age : typeof age === "string" && age.trim() !== "" ? Number(age) : NaN;
  return Number.isFinite(n) && n >= MIN_AGE && n <= MAX_AGE;
}

export function ageBlockMessage() {
  return `Simply Fit is for ages ${MIN_AGE} to ${MAX_AGE}. We didn't save health or body data for this age.`;
}

/** Shown beside every AI input. The AI is part of the product, not a setting. */
export const AI_NOTICE_COPY =
  "Meal text, photos, and voice notes are sent to OpenAI to produce an estimate, along with your diet preferences and allergies.";

/** What a person agreed to at signup, carried through the confirmation email or the Google redirect. */
export interface PendingLegal {
  terms: string;
  privacy: string;
  at: string;
}

export const PENDING_LEGAL_COOKIE = "sf_legal_pending";

export function pendingLegalNow(required: RequiredLegal = REQUIRED_LEGAL): PendingLegal | null {
  if (!required.terms || !required.privacy) return null;
  return { terms: required.terms, privacy: required.privacy, at: new Date().toISOString() };
}

/** Accepts only a well-formed, current, not-future acceptance. Anything else is ignored. */
export function readPendingLegal(value: unknown, required: RequiredLegal, now = Date.now()): { docs: LegalDoc[]; at: string } | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v.terms !== "string" || typeof v.privacy !== "string" || typeof v.at !== "string") return null;
  if (v.terms !== required.terms || v.privacy !== required.privacy) return null;
  const at = Date.parse(v.at);
  if (!Number.isFinite(at)) return null;
  // Not in the future, and not older than a week: a confirmation link that old needs a fresh yes.
  if (at > now + 60_000 || now - at > 7 * 24 * 60 * 60 * 1000) return null;
  return { docs: ["terms", "privacy"], at: new Date(at).toISOString() };
}
