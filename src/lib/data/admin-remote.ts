"use client";

import { apiPost } from "../api";
import { PROFILE_CONFLICT_MESSAGE, ProfileConflictError } from "../profile-save";
import type { DataAdapter } from "./adapter";
import type { CardioEntry, DailyLog, FoodEntry, Snapshot, WorkoutLog } from "../types";

/** Loads and writes another account through the admin server, which checks the allowlist on every call. */
export function createAdminActAdapter(userId: string): DataAdapter {
  const call = <T>(op: string, payload?: unknown) => apiPost<T>("/api/admin/act", { userId, op, payload });
  return {
    load: () => call<Snapshot>("load"),
    saveProfile: async (previous, next, fields) => {
      try {
        const res = await call<{ updatedAt?: string | null }>("saveProfile", { previous, next, fields });
        return typeof res.updatedAt === "string" ? res.updatedAt : previous.updatedAt;
      } catch (e) {
        if (e instanceof Error && e.message === PROFILE_CONFLICT_MESSAGE) throw new ProfileConflictError();
        throw e;
      }
    },
    upsertFood: (entry: FoodEntry) => call("upsertFood", entry).then(() => undefined),
    saveFoods: (entries: FoodEntry[]) => call("saveFoods", entries).then(() => undefined),
    deleteFood: (id: string) => call("deleteFood", { id }).then(() => undefined),
    upsertCardio: (entry: CardioEntry) => call("upsertCardio", entry).then(() => undefined),
    deleteCardio: (id: string) => call("deleteCardio", { id }).then(() => undefined),
    upsertDaily: (log: DailyLog, patch) => call("upsertDaily", { date: log.date, ...patch }).then(() => undefined),
    upsertWorkout: (log: WorkoutLog) => call("upsertWorkout", log).then(() => undefined),
    deleteWorkout: (id: string) => call("deleteWorkout", { id }).then(() => undefined),
    clearAll: () => call("clearAll").then(() => undefined),
  };
}
