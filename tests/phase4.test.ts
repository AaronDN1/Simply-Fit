import { describe, expect, it } from "vitest";
import { defaultSettings, type Plan, type Profile } from "../src/lib/types";
import {
  changedProfileFields,
  commitProfileSave,
  ProfileConflictError,
  revertProfileFields,
  saveVersionedProfile,
  type ProfileVersionStore,
} from "../src/lib/profile-save";
import { authCookieOptions, rememberCookieAssignment, rememberIsPersistent, REMEMBER_MAX_AGE_SECONDS } from "../src/lib/session-cookie";

function profile(patch: Partial<Profile> = {}): Profile {
  return {
    id: "user",
    email: "person@example.com",
    displayName: "A",
    intake: null,
    plan: null,
    split: null,
    settings: structuredClone(defaultSettings),
    onboardedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...patch,
  };
}

function memoryStore(initial: Profile): ProfileVersionStore & { current: () => Profile } {
  let row = initial;
  return {
    current: () => row,
    async write(expected, update) {
      if (expected && expected !== row.updatedAt) return null;
      const next = { ...row, updatedAt: String(update.updated_at) };
      if ("display_name" in update) next.displayName = String(update.display_name);
      if ("plan" in update) next.plan = update.plan as Plan | null;
      if ("settings" in update) next.settings = { ...row.settings, ...(update.settings as Profile["settings"]) };
      row = next;
      return row.updatedAt;
    },
    async read() {
      return structuredClone(row);
    },
  };
}

describe("profile saves", () => {
  it("keeps both tabs when they save different fields", async () => {
    const start = profile();
    const store = memoryStore(structuredClone(start));
    const renamed = { ...start, displayName: "B" };
    const planned = { ...start, plan: { calorieTarget: 2000 } as Plan };
    await Promise.all([
      saveVersionedProfile(start, renamed, ["displayName"], store),
      saveVersionedProfile(start, planned, ["plan"], store),
    ]);
    expect(store.current().displayName).toBe("B");
    expect(store.current().plan).toMatchObject({ calorieTarget: 2000 });
  });

  it("refuses a second save of the same field", async () => {
    const start = profile();
    const store = memoryStore(structuredClone(start));
    await saveVersionedProfile(start, { ...start, displayName: "B" }, ["displayName"], store);
    await expect(saveVersionedProfile(start, { ...start, displayName: "C" }, ["displayName"], store)).rejects.toBeInstanceOf(ProfileConflictError);
    expect(store.current().displayName).toBe("B");
  });

  it("applies a later local save onto the other field instead of replacing the profile", () => {
    const start = profile();
    const renamed = commitProfileSave(start, start, { ...start, displayName: "B" }, ["displayName"], "2026-01-02T00:00:00.000Z");
    const both = commitProfileSave(renamed, start, { ...start, plan: { calorieTarget: 1800 } as Plan }, ["plan"], "2026-01-03T00:00:00.000Z");
    expect(both.displayName).toBe("B");
    expect(both.plan).toMatchObject({ calorieTarget: 1800 });
    expect(() => commitProfileSave(both, start, { ...start, displayName: "C" }, ["displayName"], "2026-01-04T00:00:00.000Z")).toThrow(ProfileConflictError);
  });

  it("ignores billing and consent overlays when deciding what changed", () => {
    const start = profile();
    const billed = profile({
      settings: { ...start.settings, access: { plan: "paid", disabledAt: null }, legal: { acceptedAt: "2026-01-02T00:00:00.000Z", version: "2026-11-30-3" } },
    });
    expect(changedProfileFields(start, billed)).toEqual([]);
    const renamed = profile({ displayName: "B", settings: { ...start.settings, units: { weight: "kg", height: "metric" } } });
    expect(changedProfileFields(start, renamed)).toEqual(["displayName", "settings"]);
  });

  it("reverts only the fields from the failed save", () => {
    const previous = profile();
    const current = profile({ displayName: "B", plan: { calorieTarget: 1800 } as Plan, updatedAt: "2026-01-03T00:00:00.000Z" });
    const reverted = revertProfileFields(current, previous, ["displayName"]);
    expect(reverted.displayName).toBe("A");
    expect(reverted.plan).toMatchObject({ calorieTarget: 1800 });
    expect(reverted.updatedAt).toBe("2026-01-03T00:00:00.000Z");
  });
});

describe("remember me cookies", () => {
  const persistent = { path: "/", sameSite: "lax" as const, maxAge: REMEMBER_MAX_AGE_SECONDS, expires: new Date("2099-01-01T00:00:00.000Z") };

  it("strips a positive lifetime when remember me is unchecked", () => {
    const session = authCookieOptions(persistent, false);
    expect(session).toMatchObject({ path: "/", sameSite: "lax" });
    expect(session).not.toHaveProperty("maxAge");
    expect(session).not.toHaveProperty("expires");
  });

  it("keeps a sign-out cookie so the session is actually deleted", () => {
    expect(authCookieOptions({ path: "/", maxAge: 0 }, false)?.maxAge).toBe(0);
    const expires = new Date("2000-01-01T00:00:00.000Z");
    expect(authCookieOptions({ path: "/", expires }, false)?.expires).toEqual(expires);
  });

  it("leaves an existing session persistent when the remember cookie is missing", () => {
    expect(authCookieOptions(persistent, true)).toBe(persistent);
    expect(rememberIsPersistent(null)).toBe(true);
    expect(rememberIsPersistent("sb-access-token=abc")).toBe(true);
    expect(rememberIsPersistent("sb-access-token=abc; simplyfit-remember=1")).toBe(true);
    expect(rememberIsPersistent("simplyfit-remember=0")).toBe(false);
  });

  it("writes a session cookie only when remember me is unchecked", () => {
    expect(rememberCookieAssignment(false, false)).toBe("simplyfit-remember=0; Path=/; SameSite=Lax");
    expect(rememberCookieAssignment(true, true)).toBe(`simplyfit-remember=1; Path=/; SameSite=Lax; Max-Age=${REMEMBER_MAX_AGE_SECONDS}; Secure`);
  });
});
