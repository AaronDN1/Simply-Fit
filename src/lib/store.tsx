"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { changedProfileFields, newerStamp, ProfileConflictError, revertProfileFields } from "./profile-save";
import { defaultSettings, type CardioEntry, type DailyLog, type FoodEntry, type Profile, type Snapshot, type WorkoutLog } from "./types";
import { ageBlockMessage, isEligibleAge } from "./legal";
import type { DataAdapter } from "./data/adapter";
import { createLocalAdapter, writeLocalSnapshot } from "./data/local";
import { createSupabaseAdapter } from "./data/supabase";
import { getSupabaseBrowser } from "./supabase/client";
import { authMode, getCurrentUser, getSessionUser, type AuthUser } from "./auth";
import { buildDemoSnapshot } from "./data/seed";
import { writeImpersonation, type ImpersonationTarget } from "./impersonation";
import { createAdminActAdapter } from "./data/admin-remote";
import { dailyWeightPatch, type DeviceWeightSource } from "./weight-source";
import { applyCurrentCalorieFloor } from "./plan";
import posthog from "posthog-js";

type Status = "loading" | "signed_out" | "ready" | "error";

interface StoreValue {
  status: Status;
  error: string | null;
  mode: typeof authMode;
  /** Account the app is currently showing. */
  user: AuthUser | null;
  /** Account that signed in. Unchanged while an admin is impersonating. */
  actor: AuthUser | null;
  impersonating: boolean;
  data: Snapshot;
  updateProfile: (patch: Partial<Profile> | ((p: Profile) => Partial<Profile>)) => Promise<void>;
  saveFood: (e: FoodEntry) => Promise<void>;
  saveFoods: (entries: FoodEntry[]) => Promise<void>;
  deleteFood: (id: string) => Promise<void>;
  saveCardio: (e: CardioEntry) => Promise<void>;
  deleteCardio: (id: string) => Promise<void>;
  /** A health-app import passes its platform so it cannot replace a manual weight. Other writes are manual. */
  saveDaily: (date: string, patch: Partial<Omit<DailyLog, "date">>, opts?: { weightSource?: DeviceWeightSource }) => Promise<void>;
  saveWorkout: (log: WorkoutLog) => Promise<void>;
  deleteWorkout: (id: string) => Promise<void>;
  clearData: () => Promise<void>;
  loadDemoData: () => Promise<void>;
  reload: () => Promise<void>;
  beginImpersonation: (target: ImpersonationTarget) => Promise<void>;
  endImpersonation: () => Promise<void>;
}

const StoreContext = createContext<StoreValue | null>(null);

const EMPTY: Snapshot = {
  profile: {
    id: "",
    email: "",
    displayName: "",
    intake: null,
    plan: null,
    split: null,
    settings: structuredClone(defaultSettings),
    onboardedAt: null,
    createdAt: "",
    updatedAt: null,
  },
  foods: [],
  cardio: [],
  daily: [],
  workouts: [],
};

function assertHealthAge(profile: Profile) {
  if (!isEligibleAge(profile.intake?.age)) throw new Error(ageBlockMessage());
}

function restoreById<T extends { id: string }>(current: T[], previous: T[], ids: string[]) {
  const wanted = new Set(ids);
  return [...current.filter((item) => !wanted.has(item.id)), ...previous.filter((item) => wanted.has(item.id))];
}

function restoreDaily(current: DailyLog[], previous: DailyLog[], date: string) {
  const prior = previous.find((entry) => entry.date === date);
  const rest = current.filter((entry) => entry.date !== date);
  return prior ? [...rest, prior] : rest;
}

export function emptyDaily(date: string): DailyLog {
  return { date, steps: null, stepsSource: null, sleepHours: null, sleepQuality: null, weightKg: null, readiness: null };
}

/** Ties PostHog to the account that actually signed in (never the impersonated one). Resets once that session ends. */
function syncPostHogIdentity(session: AuthUser | null) {
  if (!posthog.__loaded) return;
  if (session) {
    if (posthog.get_distinct_id() !== session.id) {
      posthog.identify(session.id, { ...(session.email ? { email: session.email } : {}), ...(session.name ? { name: session.name } : {}) });
    }
  } else if (posthog.get_property("$user_state") === "identified") {
    posthog.reset();
  }
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>("loading");
  const [error, setError] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [actor, setActor] = useState<AuthUser | null>(null);
  const [impersonating, setImpersonating] = useState(false);
  const [data, setData] = useState<Snapshot>(EMPTY);
  const adapter = useRef<DataAdapter | null>(null);
  const dataRef = useRef(data);
  dataRef.current = data;

  const load = useCallback(async () => {
    try {
      const session = await getSessionUser();
      setActor(session);
      syncPostHogIdentity(session);
      if (!session) {
        writeImpersonation(null);
        setUser(null);
        setImpersonating(false);
        adapter.current = null;
        setStatus("signed_out");
        return;
      }
      const viewing = await getCurrentUser();
      const asSomeoneElse = Boolean(viewing && viewing.id !== session.id && session.isAdmin);
      setUser(viewing);
      setImpersonating(asSomeoneElse);
      const sb = getSupabaseBrowser();
      adapter.current = asSomeoneElse && viewing && sb ? createAdminActAdapter(viewing.id) : sb ? createSupabaseAdapter(sb, viewing ?? session) : createLocalAdapter(viewing ?? session);
      let snap = await adapter.current.load();
      const claimKey = "sf-billing-claim";
      if (!asSomeoneElse && sb && !snap.profile.settings.billing?.customerId && sessionStorage.getItem(claimKey) !== "1") {
        sessionStorage.setItem(claimKey, "1");
        const claim = await fetch("/api/billing/claim", { method: "POST" }).then((res) => res.json().catch(() => null)).catch(() => null);
        if (claim && typeof claim === "object" && "attached" in claim && claim.attached) snap = await adapter.current.load();
      }
      const { profile } = snap;
      if (profile.plan && profile.intake) {
        snap = { ...snap, profile: { ...profile, plan: applyCurrentCalorieFloor(profile.intake, profile.plan, profile.settings.units) } };
      }
      setData(snap);
      setStatus("ready");
    } catch (e) {
      const message = e instanceof Error ? e.message : "Something went wrong loading your data.";
      setError(message.includes("<html") || message.includes("<!DOCTYPE") ? "Couldn't reach your account. Check the connection and try again." : message);
      setStatus("error");
    }
  }, []);

  useEffect(() => {
    let alive = true;
    const run = () => {
      if (alive) void load();
    };
    run();
    const sb = getSupabaseBrowser();
    if (!sb) return () => {
      alive = false;
    };
    // Defer past the auth lock. Calling load() inside this callback deadlocks getSession/getUser and the screen stays on the logo.
    const { data: sub } = sb.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT" || event === "SIGNED_IN") setTimeout(run, 0);
    });
    return () => {
      alive = false;
      sub.subscription.unsubscribe();
    };
  }, [load]);

  /** Optimistic update + write-through. A failed save restores only the records that save changed. */
  const mutate = useCallback(async (
    next: (s: Snapshot) => Snapshot,
    persist: (a: DataAdapter) => Promise<void>,
    revert: (current: Snapshot, previous: Snapshot) => Snapshot,
  ) => {
    const previous = dataRef.current;
    const updated = next(previous);
    dataRef.current = updated;
    setData(updated);
    if (!adapter.current) return;
    try {
      await persist(adapter.current);
    } catch (e) {
      const rolled = revert(dataRef.current, previous);
      dataRef.current = rolled;
      setData(rolled);
      throw e instanceof Error ? e : new Error("Couldn't save that change.");
    }
  }, []);

  const value = useMemo<StoreValue>(() => {
    const upsert = <T extends { id: string }>(list: T[], item: T) => {
      const i = list.findIndex((x) => x.id === item.id);
      return i >= 0 ? list.map((x, j) => (j === i ? item : x)) : [...list, item];
    };
    return {
      status,
      error,
      mode: authMode,
      user,
      actor,
      impersonating,
      data,
      updateProfile: async (patch) => {
        const before = dataRef.current.profile;
        const patchObject = { ...(typeof patch === "function" ? patch(before) : patch) };
        const nextProfile = { ...before, ...patchObject };
        if (nextProfile.intake && !isEligibleAge(nextProfile.intake.age)) throw new Error(ageBlockMessage());
        if (patchObject.intake && nextProfile.plan) {
          const reviewed = applyCurrentCalorieFloor(patchObject.intake, nextProfile.plan, nextProfile.settings.units);
          if (reviewed !== nextProfile.plan) nextProfile.plan = patchObject.plan = reviewed;
        }
        const fields = changedProfileFields(before, nextProfile);
        const applyPatch = (current: Profile) => ({ ...current, ...patchObject });
        if (!fields.length) {
          const profile = applyPatch(dataRef.current.profile);
          dataRef.current = { ...dataRef.current, profile };
          setData(dataRef.current);
          return;
        }
        try {
          await mutate(
            (s) => ({ ...s, profile: applyPatch(s.profile) }),
            async (a) => {
              const updatedAt = await a.saveProfile(before, nextProfile, fields);
              if (!updatedAt) return;
              const current = dataRef.current;
              const profile = { ...current.profile, updatedAt: newerStamp(current.profile.updatedAt, updatedAt) };
              dataRef.current = { ...current, profile };
              setData(dataRef.current);
            },
            (current, previous) => ({
              ...current,
              profile: revertProfileFields(
                { ...current.profile, ...("email" in patchObject ? { email: previous.profile.email } : {}) },
                previous.profile,
                fields,
              ),
            }),
          );
        } catch (e) {
          if (e instanceof ProfileConflictError) {
            try {
              await load();
            } catch {
              // The conflict message is the one the screen should show.
            }
          }
          throw e;
        }
      },
      saveFood: (e) => {
        assertHealthAge(dataRef.current.profile);
        return mutate(
          (s) => ({ ...s, foods: upsert(s.foods, e) }),
          (a) => a.upsertFood(e),
          (current, previous) => ({ ...current, foods: restoreById(current.foods, previous.foods, [e.id]) }),
        );
      },
      saveFoods: (entries) => {
        assertHealthAge(dataRef.current.profile);
        const ids = entries.map((entry) => entry.id);
        return mutate(
          (s) => ({ ...s, foods: entries.reduce((foods, entry) => upsert(foods, entry), s.foods) }),
          (a) => a.saveFoods(entries),
          (current, previous) => ({ ...current, foods: restoreById(current.foods, previous.foods, ids) }),
        );
      },
      deleteFood: (id) => mutate(
        (s) => ({ ...s, foods: s.foods.filter((f) => f.id !== id) }),
        (a) => a.deleteFood(id),
        (current, previous) => ({ ...current, foods: restoreById(current.foods, previous.foods, [id]) }),
      ),
      saveCardio: (e) => {
        assertHealthAge(dataRef.current.profile);
        return mutate(
          (s) => ({ ...s, cardio: upsert(s.cardio, e) }),
          (a) => a.upsertCardio(e),
          (current, previous) => ({ ...current, cardio: restoreById(current.cardio, previous.cardio, [e.id]) }),
        );
      },
      deleteCardio: (id) => mutate(
        (s) => ({ ...s, cardio: s.cardio.filter((c) => c.id !== id) }),
        (a) => a.deleteCardio(id),
        (current, previous) => ({ ...current, cardio: restoreById(current.cardio, previous.cardio, [id]) }),
      ),
      saveDaily: async (date, patch, opts) => {
        assertHealthAge(dataRef.current.profile);
        const cur = dataRef.current.daily.find((d) => d.date === date) ?? emptyDaily(date);
        const changes = dailyWeightPatch(cur, patch, opts?.weightSource);
        const log = { ...cur, ...changes, date };
        await mutate(
          (s) => ({ ...s, daily: s.daily.some((d) => d.date === date) ? s.daily.map((d) => (d.date === date ? log : d)) : [...s.daily, log] }),
          (a) => a.upsertDaily(log, changes),
          (current, previous) => ({ ...current, daily: restoreDaily(current.daily, previous.daily, date) }),
        );
      },
      saveWorkout: (log) => {
        assertHealthAge(dataRef.current.profile);
        return mutate(
          (s) => ({ ...s, workouts: upsert(s.workouts, log) }),
          (a) => a.upsertWorkout(log),
          (current, previous) => ({ ...current, workouts: restoreById(current.workouts, previous.workouts, [log.id]) }),
        );
      },
      deleteWorkout: (id) => mutate(
        (s) => ({ ...s, workouts: s.workouts.filter((w) => w.id !== id) }),
        (a) => a.deleteWorkout(id),
        (current, previous) => ({ ...current, workouts: restoreById(current.workouts, previous.workouts, [id]) }),
      ),
      clearData: () => mutate(
        (s) => ({ ...s, foods: [], cardio: [], daily: [], workouts: [] }),
        (a) => a.clearAll(),
        (current, previous) => ({ ...current, foods: previous.foods, cardio: previous.cardio, daily: previous.daily, workouts: previous.workouts }),
      ),
      loadDemoData: async () => {
        if (!user || authMode !== "demo") return;
        const snap = buildDemoSnapshot(user.id, user.email, user.name || "Alex");
        writeLocalSnapshot(snap);
        await load();
      },
      reload: load,
      beginImpersonation: async (target) => {
        const session = await getSessionUser();
        if (!session || !session.isAdmin) throw new Error("Not allowed.");
        if (session.id === target.id) throw new Error("You're already signed in as this account.");
        writeImpersonation(target);
        try {
          await load();
        } catch (e) {
          writeImpersonation(null);
          await load();
          throw e instanceof Error ? e : new Error("Couldn't open that account.");
        }
      },
      endImpersonation: async () => {
        writeImpersonation(null);
        await load();
      },
    };
  }, [status, error, user, actor, impersonating, data, mutate, load]);

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error("useStore must be used inside <StoreProvider>");
  return ctx;
}

export function useUnits() {
  return useStore().data.profile.settings.units;
}
