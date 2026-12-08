import type { Profile, Snapshot, Split, WorkoutDateMove, WorkoutLog } from "./types";
import { weightTrend } from "./stats";
import { addDays, toISODate, weekdayIndex, weekStart, WEEKDAYS } from "./utils";
import { dayForDate } from "./workouts";

type ReviewData = Pick<Snapshot, "profile" | "workouts" | "foods" | "daily" | "cardio">;
type Recommendation = {
  kind: "move" | "repeat";
  move: WorkoutDateMove;
  workoutName: string;
  evidence: string;
  trialFrom?: string;
};

function nextOpenMove(split: Split, loggedDates: Set<string>, today: string, fromDay: number, toDay: number, workoutId: string) {
  let monday = weekStart(today);
  if (addDays(monday, Math.min(fromDay, toDay)) < today) monday = addDays(monday, 7);
  const from = addDays(monday, fromDay);
  const to = addDays(monday, toDay);
  const workout = dayForDate(split, from);
  const rest = dayForDate(split, to);
  if (loggedDates.has(from) || loggedDates.has(to) || workout?.id !== workoutId || workout.isRest || !rest?.isRest) return null;
  return { move: { from, to, workoutId, restId: rest.id }, workoutName: workout.name };
}

function recommendation(split: Split | null, logs: WorkoutLog[], today: string, lastWeek: string, onboarded: string | null): Recommendation | null {
  if (!split || split.rotation || split.days.length !== 7 || !onboarded || onboarded > lastWeek) return null;
  const loggedDates = new Set(logs.map((log) => log.date));
  const completed = new Set(logs.filter((log) => log.completedAt).map((log) => `${log.date}:${log.dayId}`));

  for (const trial of split.dateMoves ?? []) {
    if (trial.repeatFrom || weekStart(trial.to) !== lastWeek || !completed.has(`${trial.to}:${trial.workoutId}`) || loggedDates.has(trial.from)) continue;
    if (dayForDate(split, trial.to)?.id !== trial.workoutId || dayForDate(split, trial.from)?.id !== trial.restId) continue;
    const fromDay = weekdayIndex(trial.from);
    const toDay = weekdayIndex(trial.to);
    const proposed = nextOpenMove(split, loggedDates, today, fromDay, toDay, trial.workoutId);
    if (!proposed || proposed.move.restId !== trial.restId) continue;
    return {
      kind: "repeat",
      trialFrom: trial.from,
      ...proposed,
      evidence: `You completed ${proposed.workoutName} on ${WEEKDAYS[toDay]} after trying the one-week move.`,
    };
  }

  const earlierWeek = addDays(lastWeek, -7);
  if (onboarded > earlierWeek) return null;
  for (const [fromDay, workout] of split.days.entries()) {
    if (workout.isRest) continue;
    for (const [toDay, rest] of split.days.entries()) {
      if (!rest.isRest) continue;
      const hasPattern = [earlierWeek, lastWeek].every((monday) => {
        const from = addDays(monday, fromDay);
        const to = addDays(monday, toDay);
        return dayForDate(split, from)?.id === workout.id && dayForDate(split, to)?.isRest &&
          !loggedDates.has(from) && completed.has(`${to}:${workout.id}`);
      });
      if (!hasPattern) continue;
      const proposed = nextOpenMove(split, loggedDates, today, fromDay, toDay, workout.id);
      if (!proposed) continue;
      return {
        kind: "move",
        ...proposed,
        evidence: `You logged ${proposed.workoutName} on ${WEEKDAYS[toDay]} in each of the last two weeks. Your plan scheduled it for ${WEEKDAYS[fromDay]}.`,
      };
    }
  }
  return null;
}

export function buildWeeklyReview(data: ReviewData, today: string) {
  const { profile, workouts, foods, daily, cardio } = data;
  const weekOf = weekStart(today);
  const start = addDays(weekOf, -7);
  const end = addDays(weekOf, -1);
  const onboardedAt = profile.onboardedAt ? new Date(profile.onboardedAt) : null;
  const onboarded = onboardedAt && Number.isFinite(onboardedAt.getTime()) ? toISODate(onboardedAt) : null;
  const inWeek = (date: string) => date >= start && date <= end && (!onboarded || date >= onboarded);
  const sessions = new Set(workouts.filter((log) => log.completedAt && inWeek(log.date)).map((log) => log.date)).size;
  const mealDays = new Set(foods.filter((food) => inWeek(food.date)).map((food) => food.date)).size;
  const fullWeek = Boolean(onboarded && onboarded <= start);
  const stored = profile.settings.weeklyReviewDecision;
  const decision = stored?.weekOf === weekOf ? stored : null;
  const undoableMove = decision?.change;
  return {
    weekOf,
    start,
    end,
    fullWeek,
    sessions,
    mealDays,
    weightTrendKg: weightTrend(daily, 21, end),
    hasActivity: sessions > 0 || mealDays > 0 || workouts.some((log) => inWeek(log.date)) ||
      daily.some((log) => inWeek(log.date)) || cardio.some((log) => inWeek(log.date)),
    decision,
    canUndo: Boolean(undoableMove && undoableMove.from >= today && undoableMove.to >= today &&
      !workouts.some((log) => log.date === undoableMove.from || log.date === undoableMove.to)),
    recommendation: decision ? null : recommendation(profile.split, workouts, today, start, onboarded),
  };
}

export function weeklyReviewChoice(
  data: ReviewData,
  today: string,
  shown: ReturnType<typeof buildWeeklyReview>,
  choice: "apply" | "keep",
): Partial<Profile> {
  const current = buildWeeklyReview(data, today);
  if (current.weekOf !== shown.weekOf || current.decision) throw new Error("This weekly review has changed. Check it again before saving.");
  const { profile } = data;
  if (choice === "keep") return { settings: { ...profile.settings, weeklyReviewDecision: { weekOf: current.weekOf } } };

  const next = current.recommendation;
  const split = profile.split;
  if (!split || !next || JSON.stringify(next) !== JSON.stringify(shown.recommendation)) {
    throw new Error("Your workout schedule changed. Review the current recommendation before applying it.");
  }
  const { kind, move, workoutName } = next;
  const moves = split.dateMoves ?? [];
  const dateMoves = kind === "repeat"
    ? moves.map((trial) => trial.from === next.trialFrom && trial.workoutId === move.workoutId
      ? { ...trial, repeatFrom: weekStart(move.from) }
      : trial)
    : [...moves, move];
  return {
    split: { ...split, dateMoves },
    settings: {
      ...profile.settings,
      weeklyReviewDecision: {
        weekOf: current.weekOf,
        change: { kind, workoutName, from: move.from, to: move.to, workoutId: move.workoutId, trialFrom: next.trialFrom },
      },
    },
  };
}

export function undoWeeklyReviewMove(data: ReviewData, today: string): Partial<Profile> {
  const { profile } = data;
  const review = buildWeeklyReview(data, today);
  const change = review.decision?.change;
  const split = profile.split;
  if (!change || !split || !review.canUndo) throw new Error("This change can’t be undone once either workout date has passed or a workout has been logged.");
  const { weeklyReviewDecision: _decision, ...settings } = profile.settings;
  const moves = split.dateMoves ?? [];
  const dateMoves = change.kind === "move"
    ? moves.filter((move) => move.from !== change.from || move.to !== change.to || move.workoutId !== change.workoutId || move.repeatFrom)
    : moves.map((move) => {
        if (move.from !== change.trialFrom || move.workoutId !== change.workoutId || move.repeatFrom !== weekStart(change.from)) return move;
        const { repeatFrom: _start, repeatUntil: _end, ...trial } = move;
        return trial;
      });
  return { split: { ...split, dateMoves }, settings };
}

/** End a recurring move after this week if either of its slots is already in the past or logged. */
export function stopRecurringWorkoutMove(move: WorkoutDateMove, logs: WorkoutLog[], today: string) {
  if (!move.repeatFrom) return move;
  const monday = weekStart(today);
  const from = addDays(monday, weekdayIndex(move.from));
  const to = addDays(monday, weekdayIndex(move.to));
  const weekStarted = from < today || to < today || logs.some((log) => log.date === from || log.date === to);
  const repeatUntil = move.repeatFrom > monday ? move.repeatFrom : weekStarted ? addDays(monday, 7) : monday;
  return { ...move, repeatUntil };
}
