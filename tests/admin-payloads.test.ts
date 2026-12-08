import { describe, expect, it } from "vitest";
import { ACT_OPS, parseActPayload } from "@/lib/admin-payloads";

const FOOD = {
  id: "f1",
  date: "2026-12-04",
  meal: "lunch",
  name: "Chicken rice",
  quantity: "1 bowl",
  calories: 620,
  proteinG: 40,
  carbsG: 70,
  fatG: 15,
  source: "manual",
  createdAt: "2026-12-04T12:00:00.000Z",
};
const CARDIO = { id: "c1", date: "2026-12-04", activity: "Run", minutes: 30, intensity: "moderate", source: "manual", createdAt: "2026-12-04T12:00:00.000Z" };
const DAILY = { date: "2026-12-04", steps: 8000, stepsSource: "apple_health", sleepHours: 7.5, sleepQuality: 4, weightKg: 80, readiness: { energy: 7, soreness: 3, stress: 4, motivation: 8 } };
const SET = { id: "s1", exerciseId: "bench_press", exerciseName: "Bench press", setIndex: 0, weightKg: 60, reps: 8, rpe: 8, done: true };
const WORKOUT = { id: "w1", date: "2026-12-04", dayId: "d1", dayName: "Push", sets: [SET], notes: "", startedAt: "2026-12-04T10:00:00.000Z", completedAt: null };

function message(op: string, payload: unknown) {
  const result = parseActPayload(op, payload);
  return result.ok ? "ok" : result.error;
}

describe("admin payloads: valid data passes", () => {
  it("accepts well-formed food, cardio, daily, and workout entries", () => {
    expect(parseActPayload("upsertFood", FOOD).ok).toBe(true);
    expect(parseActPayload("upsertCardio", CARDIO).ok).toBe(true);
    expect(parseActPayload("upsertDaily", DAILY).ok).toBe(true);
    expect(parseActPayload("upsertWorkout", WORKOUT).ok).toBe(true);
  });

  it("accepts the nulls the profile actually uses for untracked days", () => {
    const empty = { date: "2026-12-04", steps: null, stepsSource: null, sleepHours: null, sleepQuality: null, weightKg: null, readiness: null };
    expect(parseActPayload("upsertDaily", empty).ok).toBe(true);
  });

  it("accepts a food list and a workout that is still in progress", () => {
    expect(parseActPayload("saveFoods", [FOOD, { ...FOOD, id: "f2" }]).ok).toBe(true);
    expect(parseActPayload("upsertWorkout", { ...WORKOUT, completedAt: null }).ok).toBe(true);
  });

  it("accepts the delete operations with an id", () => {
    for (const op of ["deleteFood", "deleteCardio", "deleteWorkout"]) expect(parseActPayload(op, { id: "x1" }).ok).toBe(true);
  });

  it("ignores the payload for operations that take none", () => {
    expect(parseActPayload("load", undefined)).toEqual({ ok: true, payload: undefined });
    expect(parseActPayload("clearAll", { anything: true }).ok).toBe(true);
  });
});

describe("admin payloads: invalid data is refused with a clear reason", () => {
  it("rejects an unknown operation", () => {
    expect(message("dropEverything", {})).toBe("Unknown admin action.");
  });

  it("rejects a date that is not YYYY-MM-DD", () => {
    expect(message("upsertFood", { ...FOOD, date: "12/04/2026" })).toContain("upsertFood data: date");
  });

  it("refuses values the database would refuse, before the write", () => {
    expect(message("upsertFood", { ...FOOD, calories: 100001 })).toContain("calories");
    expect(message("upsertFood", { ...FOOD, calories: Number.NaN })).toContain("calories");
    expect(message("upsertFood", { ...FOOD, proteinG: -1 })).toContain("proteinG");
    expect(message("upsertCardio", { ...CARDIO, minutes: 0 })).toContain("minutes");
    expect(message("upsertCardio", { ...CARDIO, minutes: 1441 })).toContain("minutes");
    expect(message("upsertDaily", { ...DAILY, sleepHours: 25 })).toContain("sleepHours");
    expect(message("upsertDaily", { ...DAILY, sleepQuality: 0 })).toContain("sleepQuality");
    expect(message("upsertDaily", { ...DAILY, weightKg: 10 })).toContain("weightKg");
  });

  it("rejects an unknown enum value", () => {
    expect(message("upsertFood", { ...FOOD, meal: "brunch" })).toContain("meal");
    expect(message("upsertCardio", { ...CARDIO, intensity: "extreme" })).toContain("intensity");
    expect(message("upsertDaily", { ...DAILY, stepsSource: "fitbit" })).toContain("stepsSource");
  });

  it("rejects a bulk food list above the cap, and a workout with too many sets", () => {
    expect(message("saveFoods", Array.from({ length: 501 }, (_, i) => ({ ...FOOD, id: `f${i}` })))).toContain("saveFoods");
    expect(message("upsertWorkout", { ...WORKOUT, sets: Array.from({ length: 501 }, (_, i) => ({ ...SET, id: `s${i}` })) })).toContain("sets");
  });

  it("rejects a delete with no id", () => {
    expect(message("deleteFood", {})).toContain("id");
  });

  it("rejects a profile save that is missing its previous or next profile", () => {
    expect(message("saveProfile", { next: {}, fields: [] })).toContain("previous");
    expect(message("saveProfile", { previous: {}, next: "not an object", fields: [] })).toContain("next");
  });

  it("names the operation so the admin can see which action was refused", () => {
    expect(message("upsertDaily", { ...DAILY, weightKg: 1000 })).toMatch(/^Invalid upsertDaily data:/);
  });
});

describe("admin payloads: the operation list", () => {
  it("covers every operation the admin client sends", () => {
    expect(ACT_OPS.sort()).toEqual(
      ["clearAll", "deleteCardio", "deleteFood", "deleteWorkout", "load", "saveFoods", "saveProfile", "upsertCardio", "upsertDaily", "upsertFood", "upsertWorkout"].sort()
    );
  });
});
