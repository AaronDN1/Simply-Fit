/**
 * Payload checks for /api/admin/act. An admin acting as someone else sends these; they are validated before any
 * write. The ranges match the database's own checks (migration 0009) so a value the database accepts is not refused
 * here, and a value the database would refuse is refused with a clear message instead of a database error.
 */
import { z } from "zod";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be a YYYY-MM-DD date");
const id = z.string().min(1).max(120);
const text = (max: number) => z.string().max(max);
const num = (lo: number, hi: number) => z.number().finite().min(lo).max(hi);
const meal = z.enum(["breakfast", "lunch", "dinner", "snack"]);
const intensity = z.enum(["easy", "moderate", "hard"]);
const dataSource = z.enum(["manual", "apple_health", "health_connect", "ai"]);

const food = z.object({
  id,
  date,
  meal,
  name: text(200),
  quantity: text(200),
  calories: num(0, 100000),
  proteinG: num(0, 10000),
  carbsG: num(0, 10000),
  fatG: num(0, 10000),
  source: z.enum(["ai", "manual"]),
  createdAt: text(60),
});

const cardio = z.object({
  id,
  date,
  activity: text(120),
  minutes: z.number().finite().gt(0).max(1440),
  intensity,
  source: dataSource,
  createdAt: text(60),
});

const readiness = z
  .object({ energy: num(0, 10), soreness: num(0, 10), stress: num(0, 10), motivation: num(0, 10) })
  .nullable();

const daily = z.object({
  date,
  steps: num(0, 200000).nullable(),
  stepsSource: dataSource.nullable(),
  sleepHours: num(0, 24).nullable(),
  sleepQuality: num(1, 5).nullable(),
  weightKg: num(20, 700).nullable(),
  readiness,
}).partial().required({ date: true });

const setLog = z.object({
  id,
  exerciseId: text(120),
  exerciseName: text(200),
  setIndex: z.number().int().min(0).max(999),
  weightKg: num(0, 1000),
  reps: z.number().int().min(0).max(1000),
  rpe: num(0, 10).nullable(),
  done: z.boolean(),
});

const workout = z.object({
  id,
  date,
  dayId: text(120),
  dayName: text(200),
  sets: z.array(setLog).max(500),
  notes: text(2000),
  startedAt: text(60),
  completedAt: text(60).nullable(),
});

const onlyId = z.object({ id });

/** Profile objects are large and the profile writer checks their fields itself, so only their shape is required here. */
const saveProfile = z.object({
  previous: z.record(z.string(), z.unknown()),
  next: z.record(z.string(), z.unknown()),
  fields: z.array(text(60)).max(200),
});

/** `null` means the operation takes no payload, which is ignored. */
const SCHEMAS: Record<string, z.ZodType | null> = {
  load: null,
  clearAll: null,
  saveProfile,
  saveFoods: z.array(food).max(500),
  upsertFood: food,
  deleteFood: onlyId,
  upsertCardio: cardio,
  deleteCardio: onlyId,
  upsertDaily: daily,
  upsertWorkout: workout,
  deleteWorkout: onlyId,
};

export const ACT_OPS = Object.keys(SCHEMAS);

export type ActPayloadResult = { ok: true; payload: unknown } | { ok: false; error: string };

export function parseActPayload(op: string, payload: unknown): ActPayloadResult {
  if (!(op in SCHEMAS)) return { ok: false, error: "Unknown admin action." };
  const schema = SCHEMAS[op];
  if (!schema) return { ok: true, payload: undefined };
  const parsed = schema.safeParse(payload);
  if (parsed.success) return { ok: true, payload: parsed.data };
  const issue = parsed.error.issues[0];
  const where = issue?.path.length ? issue.path.join(".") : "payload";
  return { ok: false, error: `Invalid ${op} data: ${where} ${issue?.message ?? "is not valid"}.` };
}
