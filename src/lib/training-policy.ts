/**
 * Deterministic checks for a training split, whether it came from the AI, the offline planner, or a template.
 *
 * These checks never reject a plan. Each problem becomes a plain-language warning shown next to the draft, so a
 * person who asked for an unusual plan still gets it, with the trade-off in front of them. Experienced users who
 * customize their own programs are not restricted (section 3.8).
 *
 * Working time per set is an assumption (SET_WORK_SECONDS). It is the same rule of thumb the coach prompt uses.
 */
import type { EquipmentAccess, Experience, Split, WorkoutDay } from "./types";
import { EXERCISE_BY_ID, SET_WORK_SECONDS, TOOLS_FOR, exercisesMinutes, type Pattern, type Tool } from "./workouts";

export { SET_WORK_SECONDS };
/** A day may run this far over the requested session length before it is flagged. */
export const SESSION_TOLERANCE = 1.1;
/** Typical hard sets per muscle per week. Above this a warning is shown. */
export const WEEKLY_SETS_TYPICAL_MAX = 20;
/** A new lifter usually does fewer sets per muscle than this. */
export const WEEKLY_SETS_NEW_LIFTER_MAX = 12;
/** RPE above this is a near-max effort, which is a lot for someone new to lifting. */
export const NEW_LIFTER_RPE_MAX = 9;

export interface TrainingContext {
  equipment: EquipmentAccess;
  sessionMinutes: number;
  experience: Experience;
}

/** The main muscle each movement pattern trains. Each set counts once, toward this muscle. */
const MUSCLE_BY_PATTERN: Record<Pattern, string> = {
  squat: "quads",
  hinge: "hamstrings",
  lunge: "quads",
  horizontal_press: "chest",
  incline_press: "chest",
  vertical_press: "shoulders",
  horizontal_pull: "back",
  vertical_pull: "back",
  lateral_raise: "shoulders",
  rear_delt: "shoulders",
  biceps: "biceps",
  triceps: "triceps",
  quad_iso: "quads",
  hamstring_iso: "hamstrings",
  glutes: "glutes",
  calves: "calves",
  core: "core",
};

const EQUIPMENT_NAME: Record<Tool, string> = {
  barbell: "a barbell",
  dumbbell: "dumbbells",
  machine: "a machine",
  cable: "a cable station",
  bodyweight: "bodyweight",
  bench: "a bench",
  pullup_bar: "a pull-up bar",
  band: "a resistance band",
  kettlebell: "a kettlebell",
};

/** Snap RPE to the nearest half point inside 5 to 10 and keep reps in order. Makes a prescription valid without a retry. */
export function tidyPrescription(split: Split): Split {
  const days = split.days.map((day) => ({
    ...day,
    exercises: day.exercises.map((ex) => ({
      ...ex,
      repsMin: Math.min(ex.repsMin, ex.repsMax),
      repsMax: Math.max(ex.repsMin, ex.repsMax),
      rpe: Math.min(10, Math.max(5, Math.round(ex.rpe * 2) / 2)),
    })),
  }));
  return { ...split, days, ...(split.rotation ? { rotation: { ...split.rotation, days } } : {}) };
}

/** Estimated minutes for one day: each set takes its working time plus the rest after it. */
export function estimateDayMinutes(day: WorkoutDay): number {
  return exercisesMinutes(day.exercises);
}

/** Hard sets per muscle across the week (non-rest days). */
export function weeklySetsByMuscle(split: Split): Map<string, number> {
  const totals = new Map<string, number>();
  for (const day of split.days) {
    if (day.isRest) continue;
    for (const ex of day.exercises) {
      const library = EXERCISE_BY_ID[ex.exerciseId];
      const muscle = library ? MUSCLE_BY_PATTERN[library.pattern] : null;
      if (!muscle) continue;
      totals.set(muscle, (totals.get(muscle) ?? 0) + ex.sets);
    }
  }
  if (split.rotation && split.days.length) {
    for (const [muscle, sets] of totals) {
      totals.set(muscle, Math.round(sets * 70 / split.days.length) / 10);
    }
  }
  return totals;
}

/** Returns plain-language warnings. An empty list means the draft passed every check. */
export function checkSplit(split: Split, context: TrainingContext): string[] {
  const warnings: string[] = [];
  const allowed = TOOLS_FOR[context.equipment];

  for (const day of split.days) {
    if (day.isRest) continue;

    // Session length.
    const minutes = estimateDayMinutes(day);
    if (minutes > context.sessionMinutes * SESSION_TOLERANCE) {
      warnings.push(`${day.name} runs about ${Math.round(minutes)} min. You asked for about ${context.sessionMinutes} min.`);
    }

    for (const ex of day.exercises) {
      // Equipment. Custom exercises that are not in the library cannot be checked, so they are flagged.
      const library = EXERCISE_BY_ID[ex.exerciseId];
      if (!library) {
        warnings.push(`${day.name}: "${ex.name}" is not in the exercise library, so its equipment could not be checked.`);
      } else {
        const missing = library.tools.filter((tool) => !allowed.includes(tool));
        if (missing.length) {
          warnings.push(`${day.name}: ${library.name} needs ${missing.map((tool) => EQUIPMENT_NAME[tool]).join(" and ")}, which is not in your setup.`);
        }
      }

      // Intensity for someone new to lifting.
      if (context.experience === "new" && ex.rpe > NEW_LIFTER_RPE_MAX) {
        warnings.push(`${day.name}: ${ex.name} is prescribed at RPE ${ex.rpe}, close to failure. That is a lot for someone new to lifting.`);
      }
    }
  }

  // Weekly volume per muscle.
  for (const [muscle, sets] of weeklySetsByMuscle(split)) {
    if (sets > WEEKLY_SETS_TYPICAL_MAX) {
      warnings.push(`${muscle} gets ${sets} hard sets a week. Most people do about 10 to 20.`);
    } else if (context.experience === "new" && sets > WEEKLY_SETS_NEW_LIFTER_MAX) {
      warnings.push(`${muscle} gets ${sets} hard sets a week. A new lifter usually needs fewer, about ${WEEKLY_SETS_NEW_LIFTER_MAX} or less.`);
    }
  }

  // Schedule and recovery.
  if (!split.rotation && split.days.length !== 7) {
    warnings.push(`The schedule lists ${split.days.length} days, but a weekly calendar needs 7.`);
  }
  if (!split.days.some((day) => day.isRest)) {
    warnings.push("This plan has no rest day. Most people need at least one full rest day a week.");
  }

  return warnings;
}
