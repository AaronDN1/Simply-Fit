import { describe, expect, it } from "vitest";
import { defaultSettings, type FoodEntry, type Snapshot, type Split, type WorkoutLog } from "@/lib/types";
import { buildWeeklyReview, stopRecurringWorkoutMove, undoWeeklyReviewMove, weeklyReviewChoice } from "@/lib/weekly-review";
import { dayForDate } from "@/lib/workouts";

const monday = "2026-12-07";

function workout(date: string, dayId = "lower", complete = true): WorkoutLog {
  return {
    id: date, date, dayId, dayName: "Lower body", sets: [], notes: "",
    startedAt: `${date}T17:00:00Z`, completedAt: complete ? `${date}T17:30:00Z` : null,
  };
}

function meal(date: string, id = date): FoodEntry {
  return { id, date, meal: "lunch", name: "Rice", quantity: "1 bowl", calories: 240, proteinG: 4, carbsG: 50, fatG: 0, source: "manual", createdAt: `${date}T12:00:00Z` };
}

function snapshot(): Snapshot {
  const split: Split = {
    id: "split", name: "Weekly plan", source: "custom",
    days: Array.from({ length: 7 }, (_, index) => ({
      id: index === 4 ? "lower" : `rest-${index}`,
      name: index === 4 ? "Lower body" : "Rest",
      focus: "", isRest: index !== 4, exercises: [],
    })),
  };
  return {
    profile: {
      id: "user", email: "user@example.test", displayName: "User", intake: null, plan: null, split,
      settings: structuredClone(defaultSettings), onboardedAt: "2026-11-22T12:00:00", createdAt: "2026-11-22T12:00:00", updatedAt: null,
    },
    foods: [],
    daily: [],
    cardio: [],
    workouts: [workout("2026-11-28"), workout("2026-12-05")],
  };
}

function apply(data: Snapshot, today = monday) {
  data.profile = { ...data.profile, ...weeklyReviewChoice(data, today, buildWeeklyReview(data, today), "apply") };
  return data.profile.split!;
}

describe("weekly review", () => {
  it("summarizes only the last full week and counts meal days rather than entries", () => {
    const data = snapshot();
    data.foods = [meal("2026-11-29"), meal("2026-12-01"), meal("2026-12-01", "same day"), meal("2026-12-07")];
    expect(buildWeeklyReview(data, monday)).toMatchObject({
      start: "2026-11-30", end: "2026-12-06", fullWeek: true, mealDays: 1, sessions: 1,
    });
    data.profile.onboardedAt = "2026-12-03T12:00:00";
    expect(buildWeeklyReview(data, monday)).toMatchObject({ fullWeek: false, mealDays: 0, recommendation: null });
  });

  it("recommends a single move from two matching off-schedule completions", () => {
    expect(buildWeeklyReview(snapshot(), monday).recommendation).toMatchObject({
      kind: "move", move: { from: "2026-12-11", to: "2026-12-12", workoutId: "lower" },
    });
    const data = snapshot();
    data.workouts[1] = workout("2026-12-05", "lower", false);
    expect(buildWeeklyReview(data, monday).recommendation).toBeNull();
    data.workouts[1] = workout("2026-12-05", "different-day");
    expect(buildWeeklyReview(data, monday).recommendation).toBeNull();
  });

  it("protects started workouts and never proposes moves for a rolling rotation", () => {
    const data = snapshot();
    data.workouts.push(workout("2026-12-12", "another-workout", false));
    expect(buildWeeklyReview(data, monday).recommendation).toBeNull();
    data.workouts.pop();
    data.profile.split!.rotation = { startDate: "2026-11-23", days: data.profile.split!.days };
    expect(buildWeeklyReview(data, monday).recommendation).toBeNull();
  });

  it("moves the next available pair if this week's workout date already passed", () => {
    expect(buildWeeklyReview(snapshot(), "2026-12-12").recommendation?.move).toMatchObject({
      from: "2026-12-18", to: "2026-12-19",
    });
  });

  it("swaps workout and rest for one week and can undo before either date has logs", () => {
    const data = snapshot();
    const base = data.profile.split!.days;
    const split = apply(data);
    expect(split.days).toBe(base);
    expect(dayForDate(split, "2026-12-11")?.isRest).toBe(true);
    expect(dayForDate(split, "2026-12-12")?.id).toBe("lower");
    expect(dayForDate(split, "2026-12-18")?.id).toBe("lower");
    expect(buildWeeklyReview(data, monday).decision?.change?.kind).toBe("move");
    const undo = undoWeeklyReviewMove(data, monday);
    expect(dayForDate(undo.split!, "2026-12-11")?.id).toBe("lower");
    data.workouts.push(workout("2026-12-12", "lower", false));
    expect(() => undoWeeklyReviewMove(data, monday)).toThrow(/can't be undone|can’t be undone/);
  });

  it("offers recurrence after a completed trial and keeps prior dates intact when it stops", () => {
    const data = snapshot();
    apply(data);
    expect(buildWeeklyReview(data, "2026-12-14").recommendation).toBeNull();
    data.workouts.push(workout("2026-12-12"));
    expect(buildWeeklyReview(data, "2026-12-14").recommendation?.kind).toBe("repeat");
    const split = apply(data, "2026-12-14");
    expect(dayForDate(split, "2026-12-04")?.id).toBe("lower");
    expect(dayForDate(split, "2026-12-12")?.id).toBe("lower");
    expect(dayForDate(split, "2026-12-18")?.isRest).toBe(true);
    expect(dayForDate(split, "2026-12-26")?.id).toBe("lower");
    const stopped = { ...split, dateMoves: [stopRecurringWorkoutMove(split.dateMoves![0], data.workouts, "2026-12-19")] };
    expect(dayForDate(stopped, "2026-12-19")?.id).toBe("lower");
    expect(dayForDate(stopped, "2026-12-25")?.id).toBe("lower");
  });

  it("records keep for just this cycle and rejects a recommendation made stale by a log", () => {
    const data = snapshot();
    const review = buildWeeklyReview(data, monday);
    data.workouts.push(workout("2026-12-12", "different-day", false));
    expect(() => weeklyReviewChoice(data, monday, review, "apply")).toThrow(/schedule changed/i);
    const keep = weeklyReviewChoice(data, monday, review, "keep");
    expect(keep.split).toBeUndefined();
    data.profile = { ...data.profile, ...keep };
    expect(buildWeeklyReview(data, monday).decision).toEqual({ weekOf: monday });
    expect(buildWeeklyReview(data, "2026-12-14").decision).toBeNull();
  });
});
