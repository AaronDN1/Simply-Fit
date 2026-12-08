import type { CardioEntry, DailyLog, FoodEntry, Plan, Profile, Split, WorkoutLog } from "./types";
import { addDays, lastNDays, toISODate, todayISO, weekdayIndex } from "./utils";
import { dayForDate, trainedExercises, exerciseHistory } from "./workouts";

export interface DayTotals {
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  meals: number;
}

export function totalsFor(foods: FoodEntry[], date: string): DayTotals {
  const day = foods.filter((f) => f.date === date);
  return {
    calories: day.reduce((s, f) => s + f.calories, 0),
    proteinG: day.reduce((s, f) => s + f.proteinG, 0),
    carbsG: day.reduce((s, f) => s + f.carbsG, 0),
    fatG: day.reduce((s, f) => s + f.fatG, 0),
    meals: new Set(day.map((f) => f.meal)).size,
  };
}

export function cardioMinutesOn(cardio: CardioEntry[], date: string) {
  return cardio.filter((c) => c.date === date).reduce((s, c) => s + c.minutes, 0);
}

export function cardioMinutesWeek(cardio: CardioEntry[], end = todayISO()) {
  const days = new Set(lastNDays(7, end));
  return cardio.filter((c) => days.has(c.date)).reduce((s, c) => s + c.minutes, 0);
}

function spreadMinutes(total: number, count: number) {
  if (count <= 0 || total <= 0) return [];
  const base = Math.floor(total / count / 5) * 5;
  const amounts = Array.from({ length: count }, () => base);
  let left = total - base * count;
  let index = 0;
  while (left > 0) {
    const add = Math.min(5, left);
    amounts[index % count] += add;
    left -= add;
    index += 1;
  }
  return amounts;
}

/** Monday-start week. Rest days are filled first, and the minutes add up to the weekly target. */
export function plannedCardioWeek(plan: Plan | null, split: Split | null, date: string) {
  const weekly = plan?.levers.cardioMinutesPerWeek ?? 0;
  if (!weekly) return [];
  const monday = addDays(date, -weekdayIndex(date));
  const dates = Array.from({ length: 7 }, (_, index) => addDays(monday, index));
  const sessions = Math.min(dates.length, Math.max(2, Math.round(weekly / 30)));
  const chosen = dates
    .map((day) => ({ date: day, rest: Boolean(dayForDate(split, day)?.isRest) }))
    .sort((a, b) => Number(b.rest) - Number(a.rest) || a.date.localeCompare(b.date))
    .slice(0, sessions)
    .map((day) => day.date)
    .sort();
  const minutes = spreadMinutes(weekly, chosen.length);
  return chosen.map((day, index) => ({ date: day, minutes: minutes[index] ?? 0 }));
}

export function plannedCardioOn(plan: Plan | null, split: Split | null, date: string) {
  return plannedCardioWeek(plan, split, date).find((day) => day.date === date)?.minutes ?? 0;
}

export function dailyFor(daily: DailyLog[], date: string) {
  return daily.find((d) => d.date === date) ?? null;
}

export function latest<T extends keyof DailyLog>(daily: DailyLog[], key: T, before = todayISO()) {
  const sorted = daily.filter((d) => d.date <= before && d[key] != null).sort((a, b) => b.date.localeCompare(a.date));
  return sorted[0] ? { date: sorted[0].date, value: sorted[0][key] as NonNullable<DailyLog[T]> } : null;
}

/** Weight series with a 7-day rolling average (only days with entries). */
export function weightSeries(daily: DailyLog[], days = 56) {
  const range = lastNDays(days);
  const byDate = new Map(daily.filter((d) => d.weightKg != null).map((d) => [d.date, d.weightKg as number]));
  const out: { date: string; weight: number | null; avg: number | null }[] = [];
  for (const date of range) {
    const window = lastNDays(7, date)
      .map((d) => byDate.get(d))
      .filter((v): v is number => v != null);
    out.push({ date, weight: byDate.get(date) ?? null, avg: window.length ? window.reduce((a, b) => a + b, 0) / window.length : null });
  }
  return out;
}

function dayNumber(iso: string) {
  return Math.floor(new Date(`${iso}T00:00:00Z`).getTime() / 86_400_000);
}

/** Weekly trend (kg/week) from distinct weigh-ins. The chart average does not count as extra points. */
export function weightTrend(daily: DailyLog[], days = 21, end = todayISO()) {
  const start = addDays(end, -(days - 1));
  const byDate = new Map<string, number>();
  for (const log of daily) {
    if (log.weightKg == null || log.date < start || log.date > end) continue;
    byDate.set(log.date, log.weightKg);
  }
  const dates = [...byDate.keys()].sort();
  if (dates.length < 4) return null;
  const span = dayNumber(dates[dates.length - 1]!) - dayNumber(dates[0]!);
  if (span < 14) return null;
  const origin = dayNumber(dates[0]!);
  const pts = dates.map((date) => ({ x: dayNumber(date) - origin, y: byDate.get(date)! }));
  const n = pts.length;
  const mx = pts.reduce((s, p) => s + p.x, 0) / n;
  const my = pts.reduce((s, p) => s + p.y, 0) / n;
  const num = pts.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0);
  const den = pts.reduce((s, p) => s + (p.x - mx) ** 2, 0);
  if (!den) return null;
  return (num / den) * 7;
}

export function nutritionAdherence(foods: FoodEntry[], plan: Plan | null, days = 7) {
  const range = lastNDays(days, addDays(todayISO(), -1));
  let logged = 0;
  let onTarget = 0;
  let proteinHit = 0;
  const calories: number[] = [];
  const protein: number[] = [];
  for (const d of range) {
    const t = totalsFor(foods, d);
    calories.push(t.calories);
    protein.push(t.proteinG);
    if (t.calories < 300) continue;
    logged++;
    if (plan && Math.abs(t.calories - plan.calorieTarget) <= plan.calorieTarget * 0.1) onTarget++;
    if (plan && t.proteinG >= plan.proteinG * 0.9) proteinHit++;
  }
  return { range, logged, onTarget, proteinHit, calories, protein };
}

export function workoutCompletion(logs: WorkoutLog[], split: Split | null, days = 28, since?: string | null) {
  const start = since ? toISODate(new Date(since)) : null;
  const range = lastNDays(days).filter((d) => !start || d >= start);
  let scheduled = 0;
  let completed = 0;
  for (const d of range) {
    const day = dayForDate(split, d);
    const done = logs.some((l) => l.date === d && l.completedAt);
    if (day && !day.isRest) {
      if (!done && d === todayISO()) continue;
      scheduled++;
      if (done) completed++;
    } else if (done) completed++;
  }
  return { scheduled, completed, rate: scheduled ? Math.min(1, completed / scheduled) : 0 };
}

export function stepSeries(daily: DailyLog[], days = 14) {
  return lastNDays(days).map((d) => dailyFor(daily, d)?.steps ?? null);
}

export function sleepSeries(daily: DailyLog[], days = 14) {
  return lastNDays(days).map((d) => dailyFor(daily, d)?.sleepHours ?? null);
}

export function average(values: (number | null)[]) {
  const v = values.filter((x): x is number => x != null);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

export function strengthHighlights(logs: WorkoutLog[], limit = 4) {
  return trainedExercises(logs)
    .slice(0, limit)
    .map((ex) => {
      const hist = exerciseHistory(logs, ex.id);
      const first = hist[0];
      const last = hist[hist.length - 1];
      const best = hist.reduce((m, p) => Math.max(m, p.bestE1rm), 0);
      return {
        ...ex,
        series: hist.map((h) => h.bestE1rm),
        best,
        change: first && last && hist.length > 1 ? (last.bestE1rm - first.bestE1rm) / first.bestE1rm : 0,
      };
    });
}

export function projectGoal(profile: Profile, daily: DailyLog[]) {
  const goal = profile.intake?.goalWeightKg;
  const currentEntry = latest(daily, "weightKg");
  const current = currentEntry?.value ?? profile.intake?.weightKg;
  if (!goal || !current) return null;
  const diff = goal - current;
  if (Math.abs(diff) < 0.3) return { reached: true as const, weeks: 0, basis: "plan" as const, current, goal };
  const trend = weightTrend(daily);
  const usable = trend && Math.sign(trend) === Math.sign(diff) && Math.abs(trend) > 0.05 ? trend : null;
  const pace = usable ?? profile.plan?.levers.weeklyRateKg ?? 0;
  if (!pace || Math.sign(pace) !== Math.sign(diff)) return { reached: false as const, weeks: null, basis: "plan" as const, current, goal };
  const weeks = Math.ceil(Math.abs(diff / pace));
  return { reached: false as const, weeks, basis: usable ? ("trend" as const) : ("plan" as const), current, goal };
}
