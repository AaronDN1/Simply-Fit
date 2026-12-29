import { mapBillingAccount, mapConsent, overlayAuthority, type ConsentHistoryRow } from "../authority";
import { defaultSettings, type CardioEntry, type DailyLog, type FoodEntry, type Profile, type WorkoutLog } from "../types";

type Row = Record<string, unknown>;

export const toFood = (r: Row): FoodEntry => ({
  id: String(r.id),
  date: String(r.date),
  meal: r.meal as FoodEntry["meal"],
  name: String(r.name),
  quantity: String(r.quantity ?? ""),
  calories: Number(r.calories),
  proteinG: Number(r.protein_g),
  carbsG: Number(r.carbs_g),
  fatG: Number(r.fat_g),
  source: r.source as FoodEntry["source"],
  createdAt: String(r.created_at),
});

export const toCardio = (r: Row): CardioEntry => ({
  id: String(r.id),
  date: String(r.date),
  activity: String(r.activity),
  minutes: Number(r.minutes),
  intensity: r.intensity as CardioEntry["intensity"],
  source: r.source as CardioEntry["source"],
  createdAt: String(r.created_at),
});

export const toDaily = (r: Row): DailyLog => ({
  date: String(r.date),
  steps: r.steps == null ? null : Number(r.steps),
  stepsSource: (r.steps_source as DailyLog["stepsSource"]) ?? null,
  sleepHours: r.sleep_hours == null ? null : Number(r.sleep_hours),
  sleepQuality: r.sleep_quality == null ? null : (Number(r.sleep_quality) as DailyLog["sleepQuality"]),
  weightKg: r.weight_kg == null ? null : Number(r.weight_kg),
  weightSource: (r.weight_source as DailyLog["weightSource"]) ?? null,
  readiness: (r.readiness as DailyLog["readiness"]) ?? null,
});

export const toWorkout = (r: Row): WorkoutLog => ({
  id: String(r.id),
  date: String(r.date),
  dayId: String(r.day_id),
  dayName: String(r.day_name),
  sets: (r.sets as WorkoutLog["sets"]) ?? [],
  notes: String(r.notes ?? ""),
  startedAt: String(r.started_at),
  completedAt: r.completed_at == null ? null : String(r.completed_at),
});

export function profileFromRow(
  row: Row,
  user: { id: string; email: string },
  billing: Row | null,
  consent: { accepted_at?: unknown; version?: unknown } | null,
  history: ConsentHistoryRow[] | null = null
): Profile {
  return {
    id: user.id,
    email: user.email || (typeof row.email === "string" ? row.email : ""),
    displayName: typeof row.display_name === "string" ? row.display_name : "",
    intake: (row.intake as Profile["intake"]) ?? null,
    plan: (row.plan as Profile["plan"]) ?? null,
    split: (row.split as Profile["split"]) ?? null,
    settings: overlayAuthority(
      { ...defaultSettings, ...((row.settings as object | null) ?? {}) },
      mapBillingAccount(billing),
      mapConsent(consent, history)
    ),
    onboardedAt: typeof row.onboarded_at === "string" ? row.onboarded_at : null,
    createdAt: String(row.created_at),
    updatedAt: typeof row.updated_at === "string" ? row.updated_at : null,
  };
}
