import { settingsForStorage } from "./authority";
import type { Profile } from "./types";

/** Columns a profile save is allowed to change. Email, billing, and consent live elsewhere. */
export const PROFILE_FIELDS = ["displayName", "intake", "plan", "split", "settings", "onboardedAt"] as const;
export type ProfileField = (typeof PROFILE_FIELDS)[number];

export const PROFILE_CONFLICT_MESSAGE = "Another tab saved this first. This screen was updated.";

export class ProfileConflictError extends Error {
  constructor() {
    super(PROFILE_CONFLICT_MESSAGE);
    this.name = "ProfileConflictError";
  }
}

export function isProfileField(value: unknown): value is ProfileField {
  return typeof value === "string" && (PROFILE_FIELDS as readonly string[]).includes(value);
}

function storedValue(profile: Profile, field: ProfileField): unknown {
  if (field === "settings") return settingsForStorage(profile.settings);
  return profile[field];
}

function sameValue(left: unknown, right: unknown) {
  return JSON.stringify(left) === JSON.stringify(right);
}

/** Fields whose stored value differs. Overlays for billing, access, and consent do not count. */
export function changedProfileFields(before: Profile, after: Profile): ProfileField[] {
  return PROFILE_FIELDS.filter((field) => !sameValue(storedValue(before, field), storedValue(after, field)));
}

export function profileUpdateRow(profile: Profile, fields: ProfileField[], updatedAt: string): Record<string, unknown> {
  const row: Record<string, unknown> = { updated_at: updatedAt };
  for (const field of fields) {
    if (field === "displayName") row.display_name = profile.displayName;
    else if (field === "intake") row.intake = profile.intake;
    else if (field === "plan") row.plan = profile.plan;
    else if (field === "split") row.split = profile.split;
    else if (field === "settings") row.settings = settingsForStorage(profile.settings);
    else row.onboarded_at = profile.onboardedAt;
  }
  return row;
}

/**
 * The conditional update matched nothing, so another write landed first.
 * Retry when every column in this save is still the value this tab loaded.
 * A different value in any of those columns is a conflict.
 */
export function profileSaveDecision(input: { loaded: Profile; server: Profile; fields: ProfileField[] }): "retry" | "conflict" {
  const overwritten = input.fields.some((field) => !sameValue(storedValue(input.loaded, field), storedValue(input.server, field)));
  return overwritten ? "conflict" : "retry";
}

export function applyProfileFields(base: Profile, source: Profile, fields: ProfileField[], updatedAt: string): Profile {
  const next: Profile = { ...base, updatedAt };
  for (const field of fields) next[field] = source[field] as never;
  return next;
}

export function revertProfileFields(current: Profile, previous: Profile, fields: ProfileField[]): Profile {
  const next: Profile = { ...current };
  for (const field of fields) next[field] = previous[field] as never;
  return next;
}

/** Keeps a newer stamp when an overlapping save finishes after this one. */
export function newerStamp(current: string | null, next: string) {
  if (!current) return next;
  const currentTime = Date.parse(current);
  const nextTime = Date.parse(next);
  if (Number.isNaN(currentTime) || Number.isNaN(nextTime)) return next;
  return nextTime >= currentTime ? next : current;
}

/** Applies one field patch onto the stored profile, or rejects it when those fields changed underneath. */
export function commitProfileSave(stored: Profile, previous: Profile, next: Profile, fields: ProfileField[], updatedAt: string): Profile {
  if (!fields.length) return stored;
  const stale = Boolean(stored.updatedAt && previous.updatedAt && stored.updatedAt !== previous.updatedAt);
  if (stale && profileSaveDecision({ loaded: previous, server: stored, fields }) === "conflict") throw new ProfileConflictError();
  return applyProfileFields(stored, next, fields, updatedAt);
}

export interface ProfileVersionStore {
  write(expected: string | null, row: Record<string, unknown>): Promise<string | null>;
  read(): Promise<Profile | null>;
}

/**
 * Updates the changed columns when `updated_at` still matches.
 * One automatic retry covers a concurrent save of different columns.
 */
export async function saveVersionedProfile(previous: Profile, next: Profile, fields: ProfileField[], store: ProfileVersionStore): Promise<string | null> {
  if (!fields.length) return previous.updatedAt;
  const wrote = await store.write(previous.updatedAt, profileUpdateRow(next, fields, new Date().toISOString()));
  if (wrote) return wrote;
  const server = await store.read();
  if (!server || profileSaveDecision({ loaded: previous, server, fields }) === "conflict") throw new ProfileConflictError();
  const retried = await store.write(server.updatedAt, profileUpdateRow(next, fields, new Date().toISOString()));
  if (!retried) throw new ProfileConflictError();
  return retried;
}
