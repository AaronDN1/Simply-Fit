import type { CardioKind, EnergyBreakdown, Goal, Intake, Plan, PlanCalculation, PlanLevers, Settings } from "./types";
import { ADULT_AGE, MIN_AGE } from "./legal";
import { clamp, round } from "./utils";
import { displayWeight, formatRate, kgToLb, lbToKg } from "./units";
import { assessNutrition, bmiOf, SUPERVISION_KCAL, warningLine } from "./nutrition-policy";

/** ~7,700 kcal per kg of body-weight change is the standard planning approximation. */
export const KCAL_PER_KG = 7700;
const BASELINE_STEPS = 2500;

const LIFESTYLE_FACTOR: Record<Intake["activityLevel"], number> = {
  sedentary: 0,
  light: 0.05,
  moderate: 0.1,
  active: 0.18,
  very_active: 0.27,
};

export const GOAL_LABEL: Record<Goal, string> = {
  fat_loss: "Lose fat",
  muscle_gain: "Build muscle",
  maintenance: "Maintain",
  recomp: "Recomposition",
  endurance: "Endurance",
  general_health: "General health",
  custom: "Custom goal",
};

export function goalDirection(goal: Goal): -1 | 0 | 1 {
  if (goal === "fat_loss") return -1;
  if (goal === "muscle_gain") return 1;
  return 0;
}

export function bmr(intake: Pick<Intake, "weightKg" | "heightCm" | "age" | "sex">) {
  const base = 10 * intake.weightKg + 6.25 * intake.heightCm - 5 * intake.age;
  const sexAdj = intake.sex === "male" ? 5 : intake.sex === "female" ? -161 : -78;
  return base + sexAdj;
}

export function kcalPerThousandSteps(weightKg: number) {
  return 0.5 * weightKg;
}

export function kcalPerCardioMinute(weightKg: number) {
  // Moderate steady-state cardio, net of resting expenditure (~5 METs net).
  return (5 * weightKg) / 60;
}

function liftingKcalPerSession(weightKg: number, minutes: number) {
  // Resistance training with rest periods, net ~3 METs.
  return (3 * weightKg * minutes) / 60;
}

/**
 * Share of cardio minutes that add energy on top of steps. Walking, running, and hiking are already
 * inside the step count, so they add nothing. Older accounts have no answer and count half.
 */
export function cardioShare(kind: CardioKind | undefined) {
  return kind === "steps" ? 0 : kind === "other" ? 1 : 0.5;
}

export function energyBreakdown(intake: Intake, levers: Pick<PlanLevers, "stepTarget" | "cardioMinutesPerWeek" | "liftingDays">): EnergyBreakdown {
  const b = bmr(intake);
  const baseline = b * 1.15; // BMR + thermic effect of food + minimal daily movement
  const stepKcal = (Math.max(0, levers.stepTarget - BASELINE_STEPS) / 1000) * kcalPerThousandSteps(intake.weightKg);
  const lifting = (levers.liftingDays * liftingKcalPerSession(intake.weightKg, intake.liftingSessionMinutes || 60)) / 7;
  const cardio = (levers.cardioMinutesPerWeek * kcalPerCardioMinute(intake.weightKg) * cardioShare(intake.cardioKind)) / 7;
  const lifestyleKcal = b * LIFESTYLE_FACTOR[intake.activityLevel];
  // Steps and the activity-level factor both estimate daily movement. Count the larger one.
  const steps = stepKcal >= lifestyleKcal ? stepKcal : 0;
  const lifestyle = lifestyleKcal > stepKcal ? lifestyleKcal : 0;
  return { bmr: b, baseline, steps, lifting, cardio, lifestyle };
}

export function maintenanceFrom(b: EnergyBreakdown) {
  return b.baseline + b.steps + b.lifting + b.cardio + b.lifestyle;
}

/**
 * Lowest calorie target a plan can use for an adult. Below this a diet needs medical supervision.
 * Adult targets also respect the sex-specific floor up to maintenance.
 */
export const MIN_CALORIES = SUPERVISION_KCAL;
/** Highest calorie target a plan can use. A sanity bound; no screen reaches it. */
export const MAX_CALORIES = 7000;
/** Ages under this use the adolescent loss cap and calorie floor. 16 and 17 stay eligible. */

/**
 * Sedentary estimated calorie needs for ages 16 and 17.
 * Dietary Guidelines for Americans, 2020–2025, Table A2-2.
 * Unspecified sex uses the male figure so an unknown sex does not get the lower floor.
 * This is a safety floor, not a prescribed intake.
 */
const MINOR_GUIDELINE_FLOOR: Record<Intake["sex"], number> = {
  female: 1800,
  male: 2400,
  unspecified: 2400,
};

/** Fastest loss the pace control will set for adults. Calorie targets can imply a faster pace. */
export const MAX_RECOMMENDED_LOSS_LB = 2;
/** Fastest loss for ages 16 and 17. The calorie control cannot go past this either. */
export const MINOR_MAX_RECOMMENDED_LOSS_LB = 1;
/** Hard ceiling for a user-selected gain pace. Recommended gain remains body-size dependent. */
export const MAX_GAIN_LB = 2.5;

export function usesMinorPlanLimits(age: number) {
  return Number.isFinite(age) && age >= MIN_AGE && age < ADULT_AGE;
}

export function maxRecommendedLossLb(age: number) {
  return usesMinorPlanLimits(age) ? MINOR_MAX_RECOMMENDED_LOSS_LB : MAX_RECOMMENDED_LOSS_LB;
}

export function maxRecommendedLossKg(age = ADULT_AGE) {
  return -lbToKg(maxRecommendedLossLb(age));
}

/** Published sedentary floor for a 16- or 17-year-old, or the adult minimum. */
export function guidelineCalorieFloor(age: number, sex: "female" | "male" | "unspecified") {
  if (!usesMinorPlanLimits(age)) return MIN_CALORIES;
  return MINOR_GUIDELINE_FLOOR[sex] ?? MINOR_GUIDELINE_FLOOR.unspecified;
}

/**
 * Hard lower limit for a plan at this maintenance estimate.
 * Adults stay above the unsupervised intake line. When maintenance itself is lower, hold at maintenance.
 * Under-18 accounts and profiles below the adult underweight threshold use maintenance as a floor.
 */
type CalorieFloorProfile = Pick<Intake, "age" | "sex" | "heightCm" | "weightKg" | "goalWeightKg">;

function holdsAtMaintenance(intake: CalorieFloorProfile) {
  return usesMinorPlanLimits(intake.age)
    || bmiOf(intake.weightKg, intake.heightCm) < 18.5
    || (intake.goalWeightKg != null && bmiOf(intake.goalWeightKg, intake.heightCm) < 18.5);
}

export function calorieFloor(intake: CalorieFloorProfile, maintenance: number) {
  if (holdsAtMaintenance(intake)) return maintenance;
  const guideline = guidelineCalorieFloor(intake.age, intake.sex);
  return Math.max(guideline, Math.min(warningLine(intake.sex), maintenance));
}

export function recommendedLossLabel(units: Settings["units"], age = ADULT_AGE) {
  const lb = maxRecommendedLossLb(age);
  if (units.weight === "lb") return `${lb} lb`;
  return `${displayWeight(lbToKg(lb), units, 2)} kg`;
}

/** True when the pace the UI would show is faster than the recommended loss. */
export function exceedsRecommendedLoss(kgPerWeek: number, units: Settings["units"], age = ADULT_AGE) {
  if (kgPerWeek >= 0) return false;
  const shown = Math.abs(displayWeight(kgPerWeek, units, units.weight === "lb" ? 1 : 2));
  const limit = units.weight === "lb" ? maxRecommendedLossLb(age) : displayWeight(lbToKg(maxRecommendedLossLb(age)), units, 2);
  return shown > limit;
}

export function aggressiveLossMessage(units: Settings["units"], age = ADULT_AGE) {
  return `We don't recommend losing faster than ${recommendedLossLabel(units, age)} a week. Anything more can be harmful and raises the risk of muscle loss.`;
}

/** About 0.5% of body weight per week. Past that, a larger share of the weight gained is fat. */
export function recommendedGainKg(intake: Pick<Intake, "weightKg">) {
  return Math.min(round(intake.weightKg * 0.005, 0.01), lbToKg(MAX_GAIN_LB));
}

export function recommendedGainLabel(intake: Intake, units: Settings["units"]) {
  const digits = units.weight === "lb" ? 1 : 2;
  return `${displayWeight(recommendedGainKg(intake), units, digits)} ${units.weight}`;
}

/** True when the pace the UI would show is faster than the recommended gain. */
export function exceedsRecommendedGain(kgPerWeek: number, intake: Intake, units: Settings["units"]) {
  if (kgPerWeek <= 0) return false;
  const digits = units.weight === "lb" ? 1 : 2;
  const shown = displayWeight(kgPerWeek, units, digits);
  const limit = displayWeight(recommendedGainKg(intake), units, digits);
  return shown > limit;
}

export function aggressiveGainMessage(intake: Intake, units: Settings["units"]) {
  return `A more muscle-focused pace for you is about ${recommendedGainLabel(intake, units)} a week or less. Faster gain is allowed, but research suggests the extra weight is more likely to be fat without a proportional increase in muscle or strength.`;
}

/** Bounds for the pace control, in kg (signed). Gain has a 2.5 lb/week hard ceiling, separate from the recommendation. */
export function rateBounds(intake: Pick<Intake, "age" | "weightKg">) {
  return {
    maxLoss: maxRecommendedLossKg(intake.age),
    maxGain: lbToKg(MAX_GAIN_LB),
  };
}

function referenceWeightKg(intake: Intake) {
  const h = intake.heightCm / 100;
  const bmi = intake.weightKg / (h * h);
  // For higher body-fat levels, base protein on a reference weight to avoid unrealistic targets.
  return bmi > 30 ? 27 * h * h : intake.weightKg;
}

const MIN_CARB_G = 50;
const MIN_FAT_PER_KG = 0.5;
const PREFERRED_FAT_PER_KG = 0.6;

function desiredProteinG(intake: Intake) {
  const refKg = referenceWeightKg(intake);
  // 1 g/lb is about 2.2 g/kg. These sit a step under that: ~0.95, ~0.91, and ~0.82 g/lb.
  const proteinPerKg = intake.goal === "fat_loss" || intake.goal === "recomp" ? 2.1 : intake.goal === "muscle_gain" ? 2.0 : 1.8;
  return round(refKg * proteinPerKg, 1);
}

function macroCaloriesNeeded(intake: Intake) {
  return desiredProteinG(intake) * 4 + round(intake.weightKg * MIN_FAT_PER_KG, 1) * 9 + MIN_CARB_G * 4;
}

const ceil10 = (n: number) => Math.ceil(n / 10) * 10;
const floor10 = (n: number) => Math.floor(n / 10) * 10;

/**
 * Lowest target a person can pick by hand (calorie slider, typed calories, macro editor).
 * This guard applies to both automatic plans and manual calorie or macro changes.
 */
export function minimumCalorieTarget(intake: CalorieFloorProfile, maintenance: number) {
  // No upper clamp: a 16- or 17-year-old's limit wins over the 7,000 kcal sanity bound.
  return Math.max(MIN_CALORIES, ceil10(calorieFloor(intake, maintenance)));
}

/**
 * Lowest target in a recommended plan, the one built from onboarding answers or the Recommended button.
 * Adults stay at or above their warning line (1,200 or 1,500) and above the protein, fat, and carb minimums,
 * but never above maintenance, so a small person is held at maintenance, not pushed into a gain.
 */
export function recommendedFloor(intake: Intake, maintenance: number) {
  const hard = minimumCalorieTarget(intake, maintenance);
  if (usesMinorPlanLimits(intake.age)) return hard;
  const wanted = ceil10(Math.max(warningLine(intake.sex), macroCaloriesNeeded(intake)));
  return Math.max(hard, Math.min(wanted, floor10(maintenance)));
}

type Limit = NonNullable<PlanCalculation["limit"]>;

/**
 * Turns a requested pace into a calorie target. The unclamped request is returned with it so the
 * screen can say what the math gave and why the plan differs. The pace is recomputed from the target.
 */
function resolveCalorieTarget(intake: Intake, maintenance: number, weeklyRateKg: number, chosen: boolean) {
  const requested = maintenance + (weeklyRateKg * KCAL_PER_KG) / 7;
  const hard = minimumCalorieTarget(intake, maintenance);
  const floor = chosen ? hard : recommendedFloor(intake, maintenance);
  const gainCeiling = floor10(maintenance + (lbToKg(MAX_GAIN_LB) * KCAL_PER_KG) / 7);
  let target = requested;
  let limit: Limit | null = null;
  if (target > MAX_CALORIES) {
    target = MAX_CALORIES;
    limit = "ceiling";
  }
  if (target > gainCeiling) {
    target = gainCeiling;
    limit = "ceiling";
  }
  // The floor is applied last so the ceiling can never push a 16- or 17-year-old past their limit.
  if (target < floor) {
    target = floor;
    if (holdsAtMaintenance(intake)) limit = "weight-stability";
    else if (chosen) limit = "warning-line";
    else limit = macroCaloriesNeeded(intake) > warningLine(intake.sex) ? "macros" : "warning-line";
  }
  target = Number.isFinite(target) ? Math.max(floor, round(target, 10)) : floor;
  // A rounding nudge is not a limit worth announcing.
  if (limit && Math.abs(requested - target) <= 15) limit = null;
  return { target, requested, weeklyRateKg: round(((target - maintenance) * 7) / KCAL_PER_KG, 0.01), limit };
}

function fitPlanMacros(intake: Intake, target: number) {
  let proteinG = desiredProteinG(intake);
  const minFatG = round(intake.weightKg * MIN_FAT_PER_KG, 1);
  // A hand-picked target can be too small for the usual protein. Protein gives way first, and the warnings say so.
  if (proteinG * 4 + minFatG * 9 + MIN_CARB_G * 4 > target) {
    proteinG = round(Math.max(0, (target - minFatG * 9 - MIN_CARB_G * 4) / 4), 1);
  }
  const fatShare = intake.goal === "endurance" ? 0.25 : 0.27;
  const preferredFatG = round(Math.max((target * fatShare) / 9, intake.weightKg * PREFERRED_FAT_PER_KG), 1);
  const spare = Math.max(0, target - proteinG * 4 - minFatG * 9 - MIN_CARB_G * 4);
  const extraFat = Math.min(Math.max(0, preferredFatG - minFatG), spare / 9);
  let fatG = round(minFatG + extraFat, 1);
  let carbsG = round((target - proteinG * 4 - fatG * 9) / 4, 1);
  if (carbsG < 0) {
    fatG = round(Math.max(0, (target - proteinG * 4 - MIN_CARB_G * 4) / 9), 1);
    carbsG = round(Math.max(0, (target - proteinG * 4 - fatG * 9) / 4), 1);
  }
  return { proteinG: Math.max(0, proteinG), fatG: Math.max(0, fatG), carbsG: Math.max(0, carbsG), target };
}

/** Says what the math gave and why the plan differs. Shown beside the plan, never hidden. */
export function limitNote(calc: PlanCalculation, target: number, rateKg: number, intake: Intake, units: Settings["units"]) {
  if (!calc.limit) return null;
  const asked = `${Math.round(calc.requestedCalories).toLocaleString()} kcal a day (${formatRate(calc.requestedWeeklyRateKg, units).toLowerCase()})`;
  const set = `${target.toLocaleString()} kcal a day, which is ${formatRate(rateKg, units).toLowerCase()}`;
  switch (calc.limit) {
    case "minor-pace":
      return `The pace you asked for works out to ${asked}. Before 18, loss is held to ${recommendedLossLabel(units, intake.age)} a week, so the plan is set at ${set}.`;
    case "minor-guideline":
      return `The pace you asked for works out to ${asked}. Before 18, calories stay at or above ${guidelineCalorieFloor(intake.age, intake.sex).toLocaleString()}, the sedentary estimate for your age and sex in the Dietary Guidelines for Americans, or at your maintenance if that is lower, so the plan is set at ${set}.`;
    case "supervision":
      return `The pace you chose works out to ${asked}. Eating under ${SUPERVISION_KCAL} calories a day needs a doctor's supervision, and Simply Fit doesn't set plans that low, so the plan is set at ${set}.`;
    case "warning-line":
      return `The pace you asked for works out to ${asked}. The plan uses ${set} to stay above its calorie floor or hold around maintenance.`;
    case "weight-stability":
      return `The pace you asked for works out to ${asked}. This profile is not offered a calorie deficit, so the plan uses ${set}.`;
    case "macros":
      return `The pace you asked for works out to ${asked}. The recommended plan is set at ${set} so protein, fat, and carbs can all stay at healthy minimums. You can still choose a faster pace on the My plan screen; it will carry a warning.`;
    case "ceiling":
      return calc.requestedWeeklyRateKg > lbToKg(MAX_GAIN_LB)
        ? `The request works out to ${asked}, above the ${MAX_GAIN_LB} lb/week gain limit, so the plan is set at ${set}.`
        : `The request works out to ${asked}, above the ${MAX_CALORIES.toLocaleString()} calorie maximum a plan can use, so the plan is set at ${set}.`;
  }
}

/**
 * Fastest loss a recommended plan can use, in kg a week (a positive number). It is the smaller of the
 * pace cap and what keeps calories at the recommended floor. Zero when maintenance is already at the floor.
 */
export function feasibleLossKg(intake: Intake, maintenance: number) {
  const byCalories = Math.max(0, ((maintenance - recommendedFloor(intake, maintenance)) * 7) / KCAL_PER_KG);
  return Math.min(Math.abs(maxRecommendedLossKg(intake.age)), byCalories);
}

export interface PaceOption {
  label: string;
  kgPerWeek: number;
  /** True when a limit set this pace, so it is the fastest the plan will offer. */
  capped: boolean;
}

/** Percent of body weight per week for each pace card. Faster stops at 1.0% or the limits, whichever is lower. */
const LOSS_PACES = [
  { label: "Gentle", share: 0.003 },
  { label: "Steady", share: 0.005 },
  { label: "Faster", share: 0.01 },
];
const GAIN_PACES = [
  { label: "Lean", share: 0.0015 },
  { label: "Steady", share: 0.0025 },
  { label: "Faster", share: 0.005 },
];

/**
 * The pace cards onboarding shows. Every option is a pace the recommended plan can actually keep,
 * the options are strictly increasing as displayed in lb and kg, and a card that would repeat the one
 * before it because of a limit is dropped. The card labelled with a limit is the fastest on offer.
 */
export function paceOptions(intake: Intake): PaceOption[] {
  const dir = goalDirection(intake.goal);
  if (dir === 0) return [];
  const w = intake.weightKg;
  const base = { ...intake, weeklyRateKg: 0, priorities: [] as Intake["priorities"] };
  const maintenance = maintenanceFrom(energyBreakdown(base, defaultLevers(base)));
  // Before 18 the calorie floor can sit above a small person's maintenance, which sets a lowest pace for a gain.
  const lowest = dir > 0 && usesMinorPlanLimits(intake.age) ? Math.max(0, ((minimumCalorieTarget(base, maintenance) - maintenance) * 7) / KCAL_PER_KG) : 0;
  const cap = Math.max(lowest, dir < 0 ? feasibleLossKg(base, maintenance) : recommendedGainKg(base));
  const options: PaceOption[] = [];
  let lastLb = 0;
  let lastKg = 0;
  for (const pace of dir < 0 ? LOSS_PACES : GAIN_PACES) {
    const raw = w * pace.share;
    const capped = raw >= cap - 1e-9;
    const kg = clamp(raw, lowest, cap);
    const lb = Number(kgToLb(kg).toFixed(1));
    const shownKg = Number(kg.toFixed(2));
    if (lb <= lastLb || shownKg <= lastKg || lb < 0.1) continue;
    options.push({ label: pace.label, kgPerWeek: kg, capped });
    lastLb = lb;
    lastKg = shownKg;
  }
  return options;
}

export function defaultLevers(intake: Intake): PlanLevers {
  const dir = goalDirection(intake.goal);
  const p = new Set(intake.priorities);

  let rate = 0;
  if (dir !== 0) {
    const requested =
      intake.weeklyRateKg > 0
        ? intake.weeklyRateKg
        : intake.weeklyRateChosen
          ? 0
          : dir < 0
            ? intake.weightKg * 0.005
            : intake.weightKg * 0.0025;
    rate = dir * requested;
    if (p.has("more_food")) rate *= 0.75;
    if (p.has("faster")) rate *= 1.2;
  } else if (intake.goal === "recomp") {
    rate = -Math.min(0.25, intake.weightKg * 0.0025);
  }
  const { maxLoss, maxGain } = rateBounds(intake);
  rate = clamp(rate, maxLoss, maxGain);

  let stepTarget = round(Math.max(intake.averageSteps, 6000), 500);
  if (dir < 0 && intake.averageSteps < 8000) stepTarget = round(Math.min(intake.averageSteps + 2000, 8000), 500);
  if (p.has("more_food")) stepTarget = Math.min(stepTarget + 1500, 14000);

  let cardio = intake.cardioMinutesPerWeek;
  if (intake.goal === "endurance") cardio = Math.max(cardio, 150);
  else if (intake.goal === "general_health") cardio = Math.max(cardio, 120);
  else if (dir < 0) cardio = Math.max(cardio, 60);
  else if (dir > 0) cardio = Math.min(Math.max(cardio, 60), 150);
  if (p.has("less_cardio")) cardio = Math.min(cardio, 60);
  cardio = round(cardio, 10);

  let days = intake.liftingDaysPerWeek;
  if (days === 0) days = intake.goal === "endurance" ? 2 : 3;
  if (intake.experience === "new") days = Math.min(days, 4);
  days = Math.min(days, 6); // keep at least one full rest day
  if (intake.goal === "endurance") days = Math.min(days, 3);
  if (p.has("fewer_days")) days = Math.max(2, days - 1);

  // A recommended plan only asks for a loss it can keep at its floor. A faster request is still
  // available by hand on My plan, with warnings, so nothing is clamped silently here.
  if (rate < 0) {
    const maintenance = maintenanceFrom(energyBreakdown(intake, { stepTarget, cardioMinutesPerWeek: cardio, liftingDays: days }));
    rate = Math.max(rate, -feasibleLossKg(intake, maintenance));
  }

  return { weeklyRateKg: round(rate, 0.01), stepTarget, cardioMinutesPerWeek: cardio, liftingDays: days };
}

interface BuildOptions {
  units?: Settings["units"];
  /**
   * The person chose these levers on My plan, or this is a saved plan being re-read.
   * Chosen plans retain the hard calorie floor but may differ from the recommended macros.
   * Without it the plan is a recommendation and stays at or above the warning line.
   */
  chosen?: boolean;
}

export function buildPlan(intake: Intake, leversIn: PlanLevers, opts: BuildOptions = {}): Plan {
  const units = opts.units ?? { weight: "lb", height: "imperial" };
  const activity = {
    stepTarget: clamp(round(leversIn.stepTarget, 500), 3000, 25000),
    cardioMinutesPerWeek: clamp(round(leversIn.cardioMinutesPerWeek, 10), 0, 600),
    liftingDays: clamp(Math.round(leversIn.liftingDays), 0, 7),
  };

  const breakdown = energyBreakdown(intake, activity);
  const maintenance = maintenanceFrom(breakdown);
  // The request is calculated exactly. Limits apply afterwards and are recorded with the plan.
  const resolved = resolveCalorieTarget(intake, maintenance, Number.isFinite(leversIn.weeklyRateKg) ? leversIn.weeklyRateKg : 0, Boolean(opts.chosen));
  const target = resolved.target;
  const weeklyRateKg = resolved.weeklyRateKg;
  const calculation: PlanCalculation = {
    requestedCalories: round(resolved.requested, 10),
    requestedWeeklyRateKg: round(leversIn.weeklyRateKg, 0.01),
    limit: resolved.limit,
  };
  const fitted = fitPlanMacros(intake, target);
  const levers: PlanLevers = { weeklyRateKg, ...activity };
  const proteinG = fitted.proteinG;
  const fatG = fitted.fatG;
  const carbsG = fitted.carbsG;

  const sleepTargetHours = intake.sleepHours >= 7 ? clamp(round(intake.sleepHours, 0.5), 7, 9) : 7.5;

  const recovery: string[] = [];
  if (levers.liftingDays >= 6) recovery.push("Keep at least one full rest day each week; it's when strength gains consolidate.");
  else recovery.push(`${7 - levers.liftingDays} rest or easy-movement days are built into your week.`);
  recovery.push(`Aim for ${sleepTargetHours} hours of sleep. It's the cheapest recovery tool you have.`);
  if (levers.weeklyRateKg < -0.005 * intake.weightKg)
    recovery.push("In a steeper deficit, keep most sets 1–3 reps shy of failure and take a lighter week if energy dips for several days.");
  else recovery.push("Train most sets 1–3 reps from failure; save all-out efforts for the last set of a lift.");
  if (levers.cardioMinutesPerWeek >= 150) recovery.push("Keep most cardio easy (you can hold a conversation) so it doesn't eat into lifting recovery.");
  recovery.push("Use the daily check-in: low energy or high soreness is a cue to go lighter, not to skip entirely.");

  const fmtW = (kg: number) => `${Math.abs(displayWeight(kg, units, 2))} ${units.weight}`;
  const explanation: string[] = [];
  const cardioNote =
    intake.cardioKind === "steps"
      ? " Your cardio is mostly walking or running, which your steps already count, so it isn't added a second time."
      : intake.cardioKind === "other"
        ? ""
        : " Some of your cardio is probably already inside your steps, so only half of it is added.";
  explanation.push(
    `Maintenance is a starting estimate of about ${round(maintenance, 10).toLocaleString()} calories a day at this activity. About ${round(breakdown.baseline, 10).toLocaleString()} of that is the cost of being alive and digesting food, plus ${round(breakdown.steps + breakdown.lifting + breakdown.cardio + breakdown.lifestyle, 10).toLocaleString()} from steps, training, and the activity level you reported.${cardioNote} Check it against your weight over a few weeks.`
  );
  const note = limitNote(calculation, target, weeklyRateKg, intake, units);
  if (note) explanation.push(note);
  if (levers.weeklyRateKg < -0.01)
    explanation.push(
      exceedsRecommendedLoss(levers.weeklyRateKg, units, intake.age)
        ? `Eating ${target.toLocaleString()} creates about a ${round(maintenance - target, 10)} calorie daily gap, roughly ${fmtW(levers.weeklyRateKg)} per week. That's faster than the ${recommendedLossLabel(units, intake.age)} a week we recommend.`
        : `Eating ${target.toLocaleString()} creates about a ${round(maintenance - target, 10)} calorie daily gap, roughly ${fmtW(levers.weeklyRateKg)} per week. That pace is an estimate. Check it against your weight over a few weeks.`
    );
  else if (levers.weeklyRateKg > 0.01)
    explanation.push(
      exceedsRecommendedGain(levers.weeklyRateKg, intake, units)
        ? `Eating ${target.toLocaleString()} gives about a ${round(target - maintenance, 10)} calorie surplus, roughly ${fmtW(levers.weeklyRateKg)} per week. That's faster than the ${recommendedGainLabel(intake, units)} a week we recommend.`
        : `Eating ${target.toLocaleString()} gives about a ${round(target - maintenance, 10)} calorie surplus, roughly ${fmtW(levers.weeklyRateKg)} per week. That pace is an estimate. Check it against your weight over a few weeks.`
    );
  else explanation.push(`Eating close to this estimate keeps your weight fairly stable while training drives the changes. Check it against your weight over a few weeks.`);
  if (usesMinorPlanLimits(intake.age)) {
    explanation.push(
      "Before 18, this plan does not recommend a calorie deficit."
    );
  }
  explanation.push(`Protein is set at ${proteinG} g, fat at ${fatG} g, and carbs at ${carbsG} g. Those grams are targets to aim for, not a measure of what your body will do.`);
  explanation.push(
    `${levers.liftingDays} lifting days, ${levers.cardioMinutesPerWeek} minutes of cardio, and ${levers.stepTarget.toLocaleString()} daily steps match what you already do${intake.experience === "new" ? " while giving you room to build the habit" : ""}.`
  );
  // The goal-weight timeline is not stored here. It depends on the latest weigh-in and the current goal
  // weight, so My plan and Progress both compute it from projectGoal when they are shown.

  const plan: Plan = {
    levers,
    calculation,
    maintenanceCalories: round(maintenance, 10),
    calorieTarget: target,
    proteinG,
    carbsG,
    fatG,
    macrosCustomized: false,
    sleepTargetHours,
    breakdown,
    recovery,
    explanation,
    warnings: [],
    generatedAt: new Date().toISOString(),
  };
  plan.warnings = planWarnings(intake, plan, units);
  return plan;
}

/** Stored copy of the warnings that matter, so anything reading plan.warnings sees them. Screens read assessNutrition live. */
function planWarnings(intake: Intake, plan: Plan, units: Settings["units"]) {
  const out: string[] = [];
  if (plan.calculation) {
    const note = limitNote(plan.calculation, plan.calorieTarget, plan.levers.weeklyRateKg, intake, units);
    if (note) out.push(note);
  }
  for (const flag of assessNutrition(intake, plan, units)) if (flag.level !== "note") out.push(flag.message);
  return out;
}

export function generatePlan(intake: Intake, units?: Settings["units"]) {
  return buildPlan(intake, defaultLevers(intake), { units });
}

/**
 * Re-reads a saved plan, for a unit change or when My plan opens. The saved calories are kept, so a plan never reads
 * differently from the one the person was shown: the stored pace is rounded and would drift the total by a few kcal.
 */
export function rebuildPlan(intake: Intake, plan: Plan, units?: Settings["units"]): Plan {
  const levers = { ...plan.levers, weeklyRateKg: rateForCalories(intake, plan.levers, plan.calorieTarget) };
  const rebuilt = buildPlan(intake, levers, { units, chosen: true });
  if (!plan.macrosCustomized) return rebuilt;
  return applyMacroTargets(intake, rebuilt, { proteinG: plan.proteinG, carbsG: plan.carbsG, fatG: plan.fatG }, units);
}

/**
 * Recalculates estimates after profile answers change without replacing the person's saved plan
 * levers, custom macros, or training split. A changed directional goal flips the existing pace;
 * non-directional goals return to the goal's neutral/recomposition default.
 */
export function recalculatePlanForIntake(previous: Intake, intake: Intake, plan: Plan, units?: Settings["units"]): Plan {
  let weeklyRateKg = plan.levers.weeklyRateKg;
  if (previous.goal !== intake.goal) {
    const direction = goalDirection(intake.goal);
    if (direction === 0) weeklyRateKg = intake.goal === "recomp" ? defaultLevers(intake).weeklyRateKg : 0;
    else {
      const bounds = rateBounds(intake);
      const magnitude = Math.abs(weeklyRateKg) > 0.01 ? Math.abs(weeklyRateKg) : Math.abs(defaultLevers(intake).weeklyRateKg);
      weeklyRateKg = direction * clamp(magnitude, 0, direction < 0 ? Math.abs(bounds.maxLoss) : bounds.maxGain);
    }
  }
  const rebuilt = buildPlan(intake, { ...plan.levers, weeklyRateKg }, { units, chosen: true });
  if (!plan.macrosCustomized) return rebuilt;
  return applyMacroTargets(intake, rebuilt, { proteinG: plan.proteinG, carbsG: plan.carbsG, fatG: plan.fatG }, units);
}

/** Show an out-of-policy legacy target at the current floor without overwriting the stored plan on read. */
export function applyCurrentCalorieFloor(intake: Intake, plan: Plan, units: Settings["units"]) {
  if (!intake.heightCm || !intake.weightKg || !plan.levers) return plan;
  const maintenance = maintenanceFrom(energyBreakdown(intake, plan.levers));
  return plan.calorieTarget < minimumCalorieTarget(intake, maintenance) ? rebuildPlan(intake, plan, units) : plan;
}

/** Solve for the weekly rate that produces a given calorie target at the current activity levers. */
export function rateForCalories(intake: Intake, levers: PlanLevers, calories: number) {
  const maintenance = maintenanceFrom(energyBreakdown(intake, levers));
  return ((calories - maintenance) * 7) / KCAL_PER_KG;
}

export interface MacroTargets {
  proteinG: number;
  carbsG: number;
  fatG: number;
}

export function caloriesForMacros(macros: MacroTargets) {
  return macros.proteinG * 4 + macros.carbsG * 4 + macros.fatG * 9;
}

/** Applies user-selected macros and recalculates the implied calorie target and pace. */
export function applyMacroTargets(intake: Intake, plan: Plan, macros: MacroTargets, units?: Settings["units"]): Plan {
  const u = units ?? { weight: "lb", height: "imperial" };
  // Anything that isn't a real amount counts as zero, and nothing can be larger than the field allows.
  const clean = (n: number) => (Number.isFinite(n) ? clamp(n, 0, 1000) : 0);
  const safe = { proteinG: clean(macros.proteinG), carbsG: clean(macros.carbsG), fatG: clean(macros.fatG) };
  const maintenance = maintenanceFrom(energyBreakdown(intake, plan.levers));
  const requested = round(caloriesForMacros(safe), 10);
  const lowest = minimumCalorieTarget(intake, maintenance);
  const highest = Math.min(MAX_CALORIES, floor10(maintenance + (lbToKg(MAX_GAIN_LB) * KCAL_PER_KG) / 7));
  let limit: PlanCalculation["limit"] = null;
  if (requested < lowest) {
    // Below the lowest plan the macros are topped up with carbs. Protein and fat stay as typed.
    safe.carbsG += (lowest - caloriesForMacros(safe)) / 4;
    limit = holdsAtMaintenance(intake) ? "weight-stability" : "warning-line";
  } else if (requested > highest) {
    const scale = highest / requested;
    safe.proteinG *= scale;
    safe.carbsG *= scale;
    safe.fatG *= scale;
    limit = "ceiling";
  }
  const calorieTarget = clamp(round(caloriesForMacros(safe), 10), lowest, Math.max(lowest, highest));
  // The pace is recomputed from the calories that will actually be used.
  const weeklyRateKg = round(((calorieTarget - maintenance) * 7) / KCAL_PER_KG, 0.01);
  const calculation: PlanCalculation = {
    requestedCalories: requested,
    requestedWeeklyRateKg: round(((requested - maintenance) * 7) / KCAL_PER_KG, 0.01),
    limit,
  };
  const next: Plan = {
    ...plan,
    levers: { ...plan.levers, weeklyRateKg },
    calculation,
    calorieTarget,
    proteinG: round(safe.proteinG, 1),
    carbsG: round(safe.carbsG, 1),
    fatG: round(safe.fatG, 1),
    macrosCustomized: true,
    generatedAt: new Date().toISOString(),
  };
  const rateText = formatRate(next.levers.weeklyRateKg, u);
  const note = limitNote(calculation, calorieTarget, weeklyRateKg, intake, u);
  next.explanation = [
    ...plan.explanation.filter((line) => !/^(Macros are manually set|Eating |Protein is set at )/.test(line) && !line.includes("works out to")),
    `Macros are manually set to ${next.proteinG} g protein, ${next.carbsG} g carbs, and ${next.fatG} g fat (${calorieTarget.toLocaleString()} kcal). That implies a pace of ${rateText} at your current activity and maintenance estimate.`,
    ...(note ? [note] : []),
  ];
  next.warnings = planWarnings(intake, next, u);
  return next;
}

/** Simple readiness score 0–100 from a 1–5 check-in (soreness and stress are inverted). */
export function readinessScore(r: { energy: number; soreness: number; stress: number; motivation: number }) {
  const s = r.energy + (6 - r.soreness) + (6 - r.stress) + r.motivation; // 4..20
  return Math.round(((s - 4) / 16) * 100);
}

export function readinessAdvice(score: number) {
  if (score >= 70) return { label: "Ready", tone: "good" as const, advice: "You're well recovered. Train as planned and push the top sets." };
  if (score >= 45) return { label: "Steady", tone: "ok" as const, advice: "Train as planned, but keep a rep or two in reserve on every set." };
  return {
    label: "Take it easier",
    tone: "low" as const,
    advice: "Consider a lighter session. Fewer sets, lower loads, or an easy walk all count. Rest is part of the plan.",
  };
}
