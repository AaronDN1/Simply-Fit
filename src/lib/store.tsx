"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { changedProfileFields, newerStamp, ProfileConflictError } from "./profile-save";
import { defaultSettings, type CardioEntry, type DailyLog, type FoodEntry, type Profile, type Snapshot, type WorkoutLog } from "./types";
import { ageBlockMessage, isEligibleAge } from "./legal";
import type { DataAdapter } from "./data/adapter";
import { createLocalAdapter, writeLocalSnapshot } from "./data/local";
import { createSupabaseAdapter } from "./data/supabase";
import { getSupabaseBrowser } from "./supabase/client";
import { authMode, getCurrentUser, getSessionUser, type AuthUser } from "./auth";
import { buildDemoSnapshot } from "./data/seed";
import { readImpersonation, writeImpersonation, type ImpersonationTarget } from "./impersonation";
import { createAdminActAdapter } from "./data/admin-remote";
import { dailyWeightPatch, type DeviceWeightSource } from "./weight-source";
import { WriteQueue } from "./write-queue";
import { clearAnalyticsPreference, stopBrowserAnalytics, syncBrowserAnalytics } from "./analytics-browser";
import { applyCurrentCalorieFloor } from "./plan";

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
  loadFoodDay: (date: string) => Promise<void>;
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

export function emptyDaily(date: string): DailyLog {
  return { date, steps: null, stepsSource: null, sleepHours: null, sleepQuality: null, weightKg: null, readiness: null };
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
  const queue = useRef<WriteQueue<Snapshot> | null>(null);
  const generation = useRef(0);
  const actorId = useRef<string | null>(null);
  const revision = useRef(0);
  const reset = useCallback(() => {
    generation.current++;
    actorId.current = null;
    adapter.current = null;
    queue.current = null;
    dataRef.current = EMPTY;
    setData(EMPTY);
    setUser(null);
    setActor(null);
    setImpersonating(false);
    setStatus("loading");
    stopBrowserAnalytics();
  }, []);

  const load = useCallback(async (startingImpersonation = false) => {
    const request = ++generation.current;
    try {
      const session = await getSessionUser();
      if (request !== generation.current) return;
      if (!session) {
        reset();
        writeImpersonation(null);
        setUser(null);
        setImpersonating(false);
        adapter.current = null;
        setStatus("signed_out");
        return;
      }
      const viewing = getCurrentUser(session) ?? session;
      const asSomeoneElse = viewing.id !== session.id;
      const sb = getSupabaseBrowser();
      const source = asSomeoneElse && sb ? createAdminActAdapter(viewing.id) : sb ? createSupabaseAdapter(sb, viewing) : createLocalAdapter(viewing);
      await queue.current?.idle;
      if (request !== generation.current) return;
      const start = revision.current;
      let snap = await source.load();
      if (request !== generation.current) return;
      const claimKey = "sf-billing-claim:" + session.id;
      if (!asSomeoneElse && sb && !snap.profile.settings.access?.disabledAt && !snap.profile.settings.billing?.customerId && sessionStorage.getItem(claimKey) !== "1") {
        sessionStorage.setItem(claimKey, "1");
        const claim = await fetch("/api/billing/claim", { method: "POST" }).then((res) => res.json().catch(() => null)).catch(() => null);
        if (claim && typeof claim === "object" && "attached" in claim && claim.attached) snap = await source.load();
      }
      if (request !== generation.current || start !== revision.current) return;
      if (snap.profile.id !== viewing.id) throw new Error("Account changed. Reload to continue.");
      actorId.current = session.id;
      setActor(session);
      setUser(viewing);
      setImpersonating(asSomeoneElse);
      adapter.current = source;
      const { profile } = snap;
      if (profile.plan && profile.intake) {
        snap = { ...snap, profile: { ...profile, plan: applyCurrentCalorieFloor(profile.intake, profile.plan, profile.settings.units) } };
      }
      queue.current = new WriteQueue(snap, (value) => {
        if (adapter.current !== source) return;
        dataRef.current = value;
        setData(value);
      });
      dataRef.current = snap;
      setData(snap);
      setError(null);
      if (!asSomeoneElse && sb) void syncBrowserAnalytics();
      setStatus("ready");
    } catch (e) {
      if (request !== generation.current) return;
      if (readImpersonation()) {
        writeImpersonation(null);
        reset();
        if (startingImpersonation) throw e;
      }
      const message = e instanceof Error ? e.message : "Something went wrong loading your data.";
      setError(message.includes("<html") || message.includes("<!DOCTYPE") ? "Couldn't reach your account. Check the connection and try again." : message);
      setStatus("error");
    }
  }, [reset]);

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
    const { data: sub } = sb.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") {
        reset();
        clearAnalyticsPreference();
        writeImpersonation(null);
        setStatus("signed_out");
      } else if (event === "SIGNED_IN" || event === "USER_UPDATED") {
        if (session?.user.id !== actorId.current) {
          reset();
          setTimeout(run, 0);
        } else if (event === "USER_UPDATED") setTimeout(run, 0);
      }
    });
    return () => {
      alive = false;
      sub.subscription.unsubscribe();
    };
  }, [load, reset]);

  const reload = useCallback(() => load(), [load]);
  const mutate = useCallback(async (
    next: (s: Snapshot) => Snapshot,
    persist: (a: DataAdapter) => Promise<void>,
  ) => {
    const source = adapter.current;
    if (!source || !queue.current || user?.id !== dataRef.current.profile.id || actor?.id !== actorId.current) throw new Error("Account changed. Reload to continue.");
    revision.current++;
    await queue.current.submit(next, () => {
      if (source !== adapter.current) throw new Error("Account changed. Reload to continue.");
      return persist(source);
    });
  }, [user?.id, actor?.id]);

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
        let stamp: string | null = null;
        const owner = adapter.current;
        if (patchObject.intake) stopBrowserAnalytics();
        try {
          await mutate(
            (s) => ({ ...s, profile: {
              ...s.profile, ...patchObject,
              updatedAt: stamp ? newerStamp(s.profile.updatedAt, stamp) : s.profile.updatedAt,
            } }),
            async (a) => {
              if (fields.length) stamp = await a.saveProfile(before, nextProfile, fields);
            },
          );
          if (patchObject.intake && !impersonating && owner === adapter.current) void syncBrowserAnalytics();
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
      loadFoodDay: async (date) => {
        const source = adapter.current;
        if (!source?.loadFoodDay) return;
        await queue.current?.idle;
        const start = revision.current;
        const entries = await source.loadFoodDay(date);
        if (start !== revision.current) throw new Error("Data changed. Retry this day.");
        if (source !== adapter.current) throw new Error("Account changed.");
        await mutate(
          (s) => ({ ...s, foods: [...s.foods.filter((f) => f.date !== date), ...entries] }),
          async () => {},
        );
      },
      saveFood: (e) => {
        assertHealthAge(dataRef.current.profile);
        return mutate(
          (s) => ({ ...s, foods: upsert(s.foods, e) }),
          (a) => a.upsertFood(e),
        );
      },
      saveFoods: (entries) => {
        assertHealthAge(dataRef.current.profile);
        return mutate(
          (s) => ({ ...s, foods: entries.reduce((foods, entry) => upsert(foods, entry), s.foods) }),
          (a) => a.saveFoods(entries),
        );
      },
      deleteFood: (id) => mutate(
        (s) => ({ ...s, foods: s.foods.filter((f) => f.id !== id) }),
        (a) => a.deleteFood(id),
      ),
      saveCardio: (e) => {
        assertHealthAge(dataRef.current.profile);
        return mutate(
          (s) => ({ ...s, cardio: upsert(s.cardio, e) }),
          (a) => a.upsertCardio(e),
        );
      },
      deleteCardio: (id) => mutate(
        (s) => ({ ...s, cardio: s.cardio.filter((c) => c.id !== id) }),
        (a) => a.deleteCardio(id),
      ),
      saveDaily: async (date, patch, opts) => {
        assertHealthAge(dataRef.current.profile);
        const cur = dataRef.current.daily.find((d) => d.date === date) ?? emptyDaily(date);
        const changes = dailyWeightPatch(cur, patch, opts?.weightSource);
        const log = { ...cur, ...changes, date };
        await mutate(
          (s) => ({ ...s, daily: s.daily.some((d) => d.date === date) ? s.daily.map((d) => (d.date === date ? { ...d, ...changes } : d)) : [...s.daily, { ...emptyDaily(date), ...changes }] }),
          (a) => a.upsertDaily(log, changes),
        );
      },
      saveWorkout: (log) => {
        assertHealthAge(dataRef.current.profile);
        return mutate(
          (s) => ({ ...s, workouts: upsert(s.workouts, log) }),
          (a) => a.upsertWorkout(log),
        );
      },
      deleteWorkout: (id) => mutate(
        (s) => ({ ...s, workouts: s.workouts.filter((w) => w.id !== id) }),
        (a) => a.deleteWorkout(id),
      ),
      clearData: () => mutate(
        (s) => ({ ...s, foods: [], cardio: [], daily: [], workouts: [] }),
        (a) => a.clearAll(),
      ),
      loadDemoData: async () => {
        if (!user || authMode !== "demo") return;
        const snap = buildDemoSnapshot(user.id, user.email, user.name || "Alex");
        writeLocalSnapshot(snap);
        await load();
      },
      reload,
      beginImpersonation: async (target) => {
        const session = await getSessionUser();
        if (!session || !session.isAdmin) throw new Error("Not allowed.");
        if (session.id === target.id) throw new Error("You're already signed in as this account.");
        await queue.current?.idle;
        reset();
        writeImpersonation(target);
        try {
          await load(true);
        } catch (e) {
          writeImpersonation(null);
          await load();
          throw e instanceof Error ? e : new Error("Couldn't open that account.");
        }
      },
      endImpersonation: async () => {
        await queue.current?.idle;
        reset();
        writeImpersonation(null);
        await load();
      },
    };
  }, [status, error, user, actor, impersonating, data, mutate, load, reload, reset]);

  return <StoreContext.Provider key={user?.id} value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error("useStore must be used inside <StoreProvider>");
  return ctx;
}

export function useUnits() {
  return useStore().data.profile.settings.units;
}
