import { describe, expect, it } from "vitest";
import { checkSplit, estimateDayMinutes, tidyPrescription, weeklySetsByMuscle, SET_WORK_SECONDS } from "@/lib/training-policy";
import { EXERCISE_BY_ID, TOOLS_FOR, recommendedSplit, templateSplit, BASIC_TEMPLATES, restDay } from "@/lib/workouts";
import type { EquipmentAccess, Experience, Split, WorkoutDay, PlannedExercise } from "@/lib/types";

function ex(exerciseId: string, name: string, over: Partial<PlannedExercise> = {}): PlannedExercise {
  return { id: `${exerciseId}-x`, exerciseId, name, sets: 3, repsMin: 8, repsMax: 10, rpe: 8, restSec: 90, weightKg: null, notes: "", ...over };
}

function day(name: string, exercises: PlannedExercise[]): WorkoutDay {
  return { id: `d-${name}`, name, focus: "", isRest: false, exercises };
}

function split(days: WorkoutDay[], rotation = false): Split {
  return { id: "s", name: "Test", source: "ai", days, ...(rotation ? { rotation: { startDate: "2026-12-01", days } } : {}) };
}

/** A well-formed Monday-to-Sunday week that every check should accept. */
function cleanWeek(): Split {
  const rest = { ...restDay(), id: `rest-${Math.random()}` };
  return split([
    day("Full body A", [ex("back_squat", "Back squat"), ex("bench_press", "Bench press"), ex("barbell_row", "Barbell row")]),
    rest,
    day("Full body B", [ex("deadlift", "Deadlift", { restSec: 150 }), ex("ohp", "Overhead press"), ex("pull_up", "Pull-up")]),
    rest,
    day("Full body C", [ex("bulgarian", "Bulgarian split squat"), ex("incline_db", "Incline dumbbell press"), ex("cable_row", "Seated cable row")]),
    rest,
    rest,
  ]);
}

const FULL_GYM = { equipment: "full_gym" as const, sessionMinutes: 45, experience: "intermediate" as const };

describe("training checks: what a clean plan looks like", () => {
  it("accepts a well-formed week with no warnings", () => {
    expect(checkSplit(cleanWeek(), FULL_GYM)).toEqual([]);
  });
});

describe("training checks: session length", () => {
  it("estimates sets times (work plus rest) per exercise", () => {
    const d = day("x", [ex("back_squat", "Back squat", { sets: 4, restSec: 180 })]);
    expect(estimateDayMinutes(d)).toBeCloseTo((4 * (SET_WORK_SECONDS + 180)) / 60);
  });

  it("warns when a day runs well over the requested session length", () => {
    const long = split([
      day("Big day", Array.from({ length: 8 }, (_, i) => ex(`x${i}`, `Exercise ${i}`, { sets: 4, restSec: 180 }))),
      ...Array.from({ length: 6 }, () => restDay()),
    ]);
    const warnings = checkSplit(long, { ...FULL_GYM, sessionMinutes: 45 });
    expect(warnings.some((w) => w.startsWith("Big day runs about") && w.includes("You asked for about 45 min"))).toBe(true);
  });

  it("does not warn inside the tolerance", () => {
    const fits = split([day("Fits", [ex("back_squat", "Back squat", { sets: 3, restSec: 120 })]), ...Array.from({ length: 6 }, () => restDay())]);
    expect(checkSplit(fits, { ...FULL_GYM, sessionMinutes: 45 }).some((w) => w.includes("runs about"))).toBe(false);
  });
});

describe("training checks: equipment", () => {
  it("names the missing equipment for a library exercise", () => {
    const warnings = checkSplit(cleanWeek(), { equipment: "bodyweight", sessionMinutes: 45, experience: "intermediate" });
    expect(warnings).toContain("Full body A: Back squat needs a barbell, which is not in your setup.");
  });

  it("flags a custom exercise that is not in the library", () => {
    const s = split([day("Odd", [ex("custom:sled_push", "Sled push")]), ...Array.from({ length: 6 }, () => restDay())]);
    expect(checkSplit(s, FULL_GYM)).toContain('Odd: "Sled push" is not in the exercise library, so its equipment could not be checked.');
  });

  it("passes when the equipment covers every exercise", () => {
    expect(checkSplit(cleanWeek(), FULL_GYM).some((w) => w.includes("needs"))).toBe(false);
  });
});

describe("training checks: weekly volume", () => {
  it("estimates seven calendar days for repeating rotations", () => {
    const rotation = split([day("Push", [ex("bench_press", "Bench press", { sets: 6 })]), restDay()], true);
    expect(weeklySetsByMuscle(rotation).get("chest")).toBe(21);
    expect(checkSplit(rotation, FULL_GYM).some((w) => w.includes("21 hard sets"))).toBe(true);
  });

  it("counts sets to the main muscle across the week", () => {
    const totals = weeklySetsByMuscle(cleanWeek());
    expect(totals.get("quads")).toBe(6);
    expect(totals.get("chest")).toBe(6);
    expect(totals.get("back")).toBe(9);
  });

  it("warns above the typical range for any lifter", () => {
    const heavy = split([day("Heavy", Array.from({ length: 8 }, () => ex("barbell_row", "Barbell row", { sets: 3 }))), ...Array.from({ length: 6 }, () => restDay())]);
    const warnings = checkSplit(heavy, { ...FULL_GYM, sessionMinutes: 180 });
    expect(warnings).toContain("back gets 24 hard sets a week. Most people do about 10 to 20.");
  });

  it("warns a new lifter at a lower volume than an intermediate", () => {
    const mid = split([day("Mid", [ex("barbell_row", "Barbell row", { sets: 13 })]), ...Array.from({ length: 6 }, () => restDay())]);
    expect(checkSplit(mid, { ...FULL_GYM, experience: "intermediate" }).some((w) => w.startsWith("back gets"))).toBe(false);
    expect(checkSplit(mid, { ...FULL_GYM, experience: "new" }).some((w) => w.includes("A new lifter usually needs fewer"))).toBe(true);
  });
});

describe("training checks: schedule and rest", () => {
  it("warns when a weekly calendar lists the wrong number of days", () => {
    const short = split([day("Only", [ex("back_squat", "Back squat")]), restDay(), restDay()]);
    expect(checkSplit(short, FULL_GYM)).toContain("The schedule lists 3 days, but a weekly calendar needs 7.");
  });

  it("does not require 7 entries for a rotation", () => {
    const rotation = split([day("Only", [ex("back_squat", "Back squat")]), restDay()], true);
    expect(checkSplit(rotation, FULL_GYM).some((w) => w.includes("needs 7"))).toBe(false);
  });

  it("warns when there is no rest day at all", () => {
    const seven = split(Array.from({ length: 7 }, (_, i) => day(`Day ${i + 1}`, [ex("back_squat", "Back squat")])));
    expect(checkSplit(seven, FULL_GYM)).toContain("This plan has no rest day. Most people need at least one full rest day a week.");
  });
});

describe("training checks: intensity and prescriptions", () => {
  it("warns a new lifter about near-max effort", () => {
    const s = split([day("Hard", [ex("back_squat", "Back squat", { rpe: 9.5 })]), ...Array.from({ length: 6 }, () => restDay())]);
    expect(checkSplit(s, { ...FULL_GYM, experience: "new" }).some((w) => w.includes("RPE 9.5, close to failure"))).toBe(true);
    expect(checkSplit(s, { ...FULL_GYM, experience: "intermediate" }).some((w) => w.includes("close to failure"))).toBe(false);
  });

  it("snaps RPE to the nearest half point inside 5 to 10 and keeps reps in order", () => {
    const messy = split([day("Messy", [ex("back_squat", "Back squat", { rpe: 8.3, repsMin: 12, repsMax: 6 }), ex("bench_press", "Bench press", { rpe: 11 })])]);
    const tidy = tidyPrescription(messy).days[0].exercises;
    expect(tidy[0]).toMatchObject({ rpe: 8.5, repsMin: 6, repsMax: 12 });
    expect(tidy[1].rpe).toBe(10);
  });

  it("keeps a rotation's copy of the days in step with the tidied days", () => {
    const rot = split([day("R", [ex("back_squat", "Back squat", { rpe: 8.3 })]), restDay()], true);
    const tidy = tidyPrescription(rot);
    expect(tidy.rotation?.days[0].exercises[0].rpe).toBe(8.5);
  });
});

describe("the built-in planner fits the requested session length", () => {
  const equipment: EquipmentAccess[] = ["full_gym", "home_gym", "home_dumbbells", "bodyweight"];
  const styles = ["hypertrophy", "strength", "general", "athletic"] as const;

  it("every training day fits 45 minutes, or keeps only the two-exercise minimum", () => {
    for (const eq of equipment)
      for (let days = 1; days <= 6; days++)
        for (const s of styles) {
          const built = recommendedSplit({ equipment: eq, trainingStyle: s, liftingSessionMinutes: 45 }, days);
          for (const d of built.days) {
            if (d.isRest) continue;
            const minutes = estimateDayMinutes(d);
            expect(minutes <= 45 || d.exercises.length <= 2, `${eq} ${days}d ${s} ${d.name} ${minutes.toFixed(1)} min`).toBe(true);
          }
        }
  });

  it("drops accessories before compound lifts", () => {
    const built = recommendedSplit({ equipment: "full_gym", trainingStyle: "strength", liftingSessionMinutes: 45 }, 3);
    for (const d of built.days) {
      if (d.isRest) continue;
      const kept = d.exercises.map((e) => EXERCISE_BY_ID[e.exerciseId]?.compound);
      // Once an accessory appears, no compound lift may follow it in the trimmed list: all compounds come first.
      const firstAccessory = kept.indexOf(false);
      if (firstAccessory >= 0) expect(kept.slice(firstAccessory).every((c) => c === false)).toBe(true);
    }
  });

  it("leaves a day alone when the session is generous", () => {
    const generous = recommendedSplit({ equipment: "full_gym", trainingStyle: "hypertrophy", liftingSessionMinutes: 180 }, 4);
    const none = recommendedSplit({ equipment: "full_gym", trainingStyle: "hypertrophy" }, 4);
    expect(generous.days.map((d) => d.exercises.length)).toEqual(none.days.map((d) => d.exercises.length));
  });

  it("the built-in strength split no longer runs past 45 minutes", () => {
    const built = recommendedSplit({ equipment: "full_gym", trainingStyle: "strength", liftingSessionMinutes: 45 }, 4);
    expect(checkSplit(built, { equipment: "full_gym", sessionMinutes: 45, experience: "intermediate" }).filter((w) => w.includes("runs about"))).toEqual([]);
  });
});

describe("the built-in planners never fail the equipment check", () => {
  const equipment: EquipmentAccess[] = ["full_gym", "home_gym", "home_dumbbells", "bodyweight"];
  const experiences: Experience[] = ["new", "intermediate", "advanced"];

  it("every library exercise in a recommended split is available for the equipment that chose it", () => {
    for (const eq of equipment)
      for (let days = 1; days <= 6; days++)
        for (const s of ["hypertrophy", "strength", "general", "athletic"] as const) {
          const built = recommendedSplit({ equipment: eq, trainingStyle: s }, days);
          for (const d of built.days)
            for (const e of d.exercises) {
              const lib = EXERCISE_BY_ID[e.exerciseId];
              expect(lib, `${e.name} must be in the library`).toBeDefined();
              expect(lib.tools.every((t) => TOOLS_FOR[eq].includes(t)), `${lib.name} on ${eq}`).toBe(true);
            }
        }
  });

  it("no built-in template or recommendation produces an equipment warning", () => {
    for (const eq of equipment)
      for (const exp of experiences) {
        for (const t of BASIC_TEMPLATES) {
          const warnings = checkSplit(templateSplit({ equipment: eq, trainingStyle: "hypertrophy" }, t.id), { equipment: eq, sessionMinutes: 180, experience: exp });
          expect(warnings.filter((w) => w.includes("not in your setup"))).toEqual([]);
        }
      }
  });
});
