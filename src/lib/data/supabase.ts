"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { DataAdapter } from "./adapter";
import { loadNewestFirst } from "../account-export";
import { foodMealRows } from "../meal-log";
import { saveVersionedProfile } from "../profile-save";
import { profileFromRow, toCardio, toDaily, toFood, toWorkout } from "./rows";
import { defaultSettings, type FoodEntry, type Profile } from "../types";
import { addDays, todayISO } from "../utils";

type Row = Record<string, unknown>;

const HISTORY_DAYS = 365;
export const RECENT_FOOD_DAYS = 30;

function check<T extends { error: { message: string } | null }>(res: T) {
  if (res.error) throw new Error(res.error.message);
  return res;
}

export function createSupabaseAdapter(supabase: SupabaseClient, user: { id: string; email: string; name?: string }): DataAdapter {
  const uid = user.id;
  const since = addDays(todayISO(), -HISTORY_DAYS);

  return {
    async loadFoodDay(date) {
      const rows = await loadNewestFirst(async (from, to) => {
        const response = await supabase.from("food_entries").select("*").eq("user_id", uid)
          .eq("date", date).order("created_at", { ascending: false }).order("id", { ascending: false }).range(from, to);
        return check(response).data ?? [];
      });
      return rows.map(toFood);
    },
    async load() {
      const year = (table: "food_entries" | "cardio_entries" | "workout_logs", order: "created_at" | "date") =>
        loadNewestFirst(async (from, to) => {
          const res = await supabase.from(table).select("*").eq("user_id", uid).gte("date", table === "food_entries" ? addDays(todayISO(), -RECENT_FOOD_DAYS) : since).order(order, { ascending: false }).order("id", { ascending: false }).range(from, to);
          check(res);
          return (res.data ?? []) as Row[];
        });
      const [p, f, c, d, w, billing, consent, history] = await Promise.all([
        supabase.from("profiles").select("*").eq("id", uid).maybeSingle(),
        year("food_entries", "created_at"),
        year("cardio_entries", "created_at"),
        supabase.from("daily_logs").select("*").eq("user_id", uid).gte("date", since).order("date"),
        year("workout_logs", "date"),
        supabase.from("billing_accounts").select("*").eq("user_id", uid).maybeSingle(),
        supabase.from("account_consents").select("accepted_at, version").eq("user_id", uid).maybeSingle(),
        supabase.from("consent_history").select("document, version, accepted_at, source").eq("user_id", uid).order("accepted_at", { ascending: false }).limit(200),
      ]);
      [p, d, billing, consent, history].forEach(check);

      if (billing.data?.disabled_at) {
        return {
          profile: profileFromRow({}, user, billing.data as Row, null),
          foods: [], cardio: [], daily: [], workouts: [],
        };
      }
      let row = p.data as Row | null;
      if (!row) {
        const ins = await supabase
          .from("profiles")
          .upsert({ id: uid, email: user.email, display_name: user.name ?? "", settings: defaultSettings })
          .select("*")
          .single();
        check(ins);
        row = ins.data as Row;
      }
      const profile: Profile = profileFromRow(
        row,
        { id: uid, email: user.email },
        billing.data as Row | null,
        consent.data as { accepted_at?: unknown; version?: unknown } | null,
        (history.data ?? []) as Row[]
      );
      return {
        profile,
        foods: f.map(toFood),
        cardio: c.map(toCardio),
        daily: (d.data ?? []).map(toDaily),
        workouts: w.map(toWorkout),
      };
    },
    async saveProfile(previous, next, fields) {
      return saveVersionedProfile(previous, next, fields, {
        async write(expected, row) {
          let query = supabase.from("profiles").update(row).eq("id", uid);
          if (expected) query = query.eq("updated_at", expected);
          const res = await query.select("updated_at").maybeSingle();
          if (res.error) throw new Error(res.error.message);
          const stamp = res.data?.updated_at;
          return typeof stamp === "string" ? stamp : null;
        },
        async read() {
          const res = await supabase.from("profiles").select("*").eq("id", uid).maybeSingle();
          if (res.error) throw new Error(res.error.message);
          if (!res.data) return null;
          return profileFromRow(res.data as Row, { id: uid, email: previous.email }, null, null);
        },
      });
    },
    async saveFoods(entries: FoodEntry[]) {
      if (!entries.length) return;
      check(await supabase.rpc("save_food_meal", { p_user: uid, p_rows: foodMealRows(entries) }));
    },
    async upsertFood(e) {
      check(
        await supabase.from("food_entries").upsert({
          id: e.id,
          user_id: uid,
          date: e.date,
          meal: e.meal,
          name: e.name,
          quantity: e.quantity,
          calories: Math.round(e.calories),
          protein_g: e.proteinG,
          carbs_g: e.carbsG,
          fat_g: e.fatG,
          source: e.source,
          created_at: e.createdAt,
        })
      );
    },
    async deleteFood(id) {
      check(await supabase.from("food_entries").delete().eq("id", id).eq("user_id", uid));
    },
    async upsertCardio(e) {
      check(
        await supabase.from("cardio_entries").upsert({
          id: e.id,
          user_id: uid,
          date: e.date,
          activity: e.activity,
          minutes: e.minutes,
          intensity: e.intensity,
          source: e.source,
          created_at: e.createdAt,
        })
      );
    },
    async deleteCardio(id) {
      check(await supabase.from("cardio_entries").delete().eq("id", id).eq("user_id", uid));
    },
    async upsertDaily(log, patch) {
      check(await supabase.rpc("save_daily_patch", {
        p_date: log.date,
        p_patch: {
          steps: patch.steps,
          steps_source: patch.stepsSource,
          sleep_hours: patch.sleepHours,
          sleep_quality: patch.sleepQuality,
          weight_kg: patch.weightKg,
          weight_source: patch.weightSource,
          readiness: patch.readiness,
        },
      }));
    },
    async upsertWorkout(l) {
      check(
        await supabase.from("workout_logs").upsert({
          id: l.id,
          user_id: uid,
          date: l.date,
          day_id: l.dayId,
          day_name: l.dayName,
          sets: l.sets,
          notes: l.notes,
          started_at: l.startedAt,
          completed_at: l.completedAt,
        })
      );
    },
    async deleteWorkout(id) {
      check(await supabase.from("workout_logs").delete().eq("id", id).eq("user_id", uid));
    },
    async clearAll() {
      check(await supabase.rpc("clear_tracking_logs", { p_user: uid }));
    },
  };
}
