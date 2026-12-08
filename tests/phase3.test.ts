import { describe, expect, it } from "vitest";
import { loadNewestFirst } from "../src/lib/account-export";
import { foodMealRows } from "../src/lib/meal-log";
import { plannedCardioOn, plannedCardioWeek, weightTrend } from "../src/lib/stats";
import { dayForDate, rotationSummary, syncRotation } from "../src/lib/workouts";
import { buildWeeklyReview } from "../src/lib/weekly-review";
import { defaultSettings, type DailyLog, type FoodEntry, type Plan, type Profile, type Split, type WorkoutDay } from "../src/lib/types";
import { addDays } from "../src/lib/utils";

function day(name: string, isRest = false): WorkoutDay {
  return { id: name, name, focus: name, isRest, exercises: [] };
}

function split(days: WorkoutDay[], startDate: string, staleName = "Old"): Split {
  return {
    id: "split",
    name: "Rotation",
    source: "custom",
    days,
    rotation: { startDate, days: days.map((item) => ({ ...item, name: staleName })) },
  };
}

function log(date: string, weightKg: number | null): DailyLog {
  return { date, steps: null, stepsSource: null, sleepHours: null, sleepQuality: null, weightKg, readiness: null };
}

const plan = { levers: { cardioMinutesPerWeek: 210 } } as Plan;

describe("history paging", () => {
  it("includes the newest meal when a year has more than one page", async () => {
    const newestFirst = Array.from({ length: 1001 }, (_, index) => 1000 - index);
    const rows = await loadNewestFirst(async (from, to) => newestFirst.slice(from, to + 1));
    expect(rows).toHaveLength(1001);
    expect(rows.at(-1)).toBe(1000);
    expect(rows[0]).toBe(0);
  });
});

describe("rotation schedule", () => {
  const start = "2026-11-30";

  it("schedules the edited list, including a rest day, and ignores the stale copy", () => {
    const rotation = split([day("Push"), day("Rest", true)], start);
    expect(dayForDate(rotation, start)?.name).toBe("Push");
    expect(dayForDate(rotation, addDays(start, 1))?.isRest).toBe(true);
    expect(dayForDate(syncRotation({ ...rotation, days: [{ ...rotation.days[0]!, name: "Chest" }, rotation.days[1]!] }), start)?.name).toBe("Chest");
    expect(rotationSummary(rotation)).toContain("one calendar day at a time");
    expect(rotationSummary(rotation)).toContain("1 rest day in this list");
    expect(rotationSummary(rotation)).not.toContain("as needed");
  });

  it("schedules the full weekly cardio target", () => {
    const rotation = split([day("Push"), day("Pull"), day("Legs")], start);
    const week = Array.from({ length: 7 }, (_, index) => addDays(start, index));
    const total = week.reduce((sum, date) => sum + plannedCardioOn(plan, rotation, date), 0);
    expect(total).toBe(210);
    expect(plannedCardioWeek(plan, rotation, start).reduce((sum, item) => sum + item.minutes, 0)).toBe(210);
  });
});

describe("weight trend", () => {
  const end = "2026-11-30";

  it("stays hidden until four weigh-ins span two weeks", () => {
    expect(weightTrend([log("2026-11-24", 80)], 21, end)).toBeNull();
    expect(weightTrend([log("2026-11-20", 80), log("2026-11-24", 80), log("2026-11-28", 80), log("2026-11-30", 81)], 21, end)).toBeNull();
    const trend = weightTrend([log("2026-11-16", 80), log("2026-11-21", 80.4), log("2026-11-26", 80.8), log("2026-11-30", 81.2)], 21, end);
    expect(trend).not.toBeNull();
    expect(trend!).toBeGreaterThan(0);
  });

  it("says the weekly review does not have enough data", () => {
    const profile = { plan: null, split: null, onboardedAt: null, settings: defaultSettings } as Profile;
    const review = buildWeeklyReview({ profile, foods: [], cardio: [], daily: [log("2026-11-28", 80)], workouts: [] }, end);
    expect(review.weightTrendKg).toBeNull();
  });
});

describe("meal rows", () => {
  it("keeps the same ids for a retry", () => {
    const entries: FoodEntry[] = [
      { id: "11111111-1111-4111-8111-111111111111", date: "2026-11-30", meal: "lunch", name: "Rice", quantity: "150 g", calories: 190, proteinG: 4, carbsG: 42, fatG: 0.4, source: "ai", createdAt: "2026-11-30T12:00:00.000Z" },
      { id: "22222222-2222-4222-8222-222222222222", date: "2026-11-30", meal: "lunch", name: "Chicken", quantity: "8 oz", calories: 250, proteinG: 46, carbsG: 0, fatG: 6, source: "ai", createdAt: "2026-11-30T12:00:00.000Z" },
    ];
    expect(foodMealRows(entries).map((row) => row.id)).toEqual(foodMealRows(entries).map((row) => row.id));
    expect(foodMealRows(entries)).toHaveLength(2);
  });
});
