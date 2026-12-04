/**
 * Nutrition safety policy: the lines, the warnings, and the reference tables.
 * Pure functions with no UI. Every screen reads the same rules from here.
 *
 * The numbers and their sources are in docs/launch-hardening/nutrition-thresholds.md.
 * Policy in one paragraph: the plan is calculated exactly, then limits are applied in the open.
 * 1,200 kcal (women) and 1,500 kcal (men) are warning lines, not floors. 800 kcal is the lowest
 * plan Simply Fit sets for an adult. Ages 16 and 17 keep hard limits. Logging food is never limited.
 */
import type { Intake, Plan, Settings } from "./types";
import { formatRate } from "./units";

type Sex = Intake["sex"];
type Units = Settings["units"];

/** Below this a diet needs medical supervision. No plan is set below it. */
export const SUPERVISION_KCAL = 800;

/** Harvard Health's minimums without supervision. Unspecified sex uses the higher line. */
export const WARNING_KCAL: Record<Sex, number> = { female: 1200, male: 1500, unspecified: 1500 };

export function warningLine(sex: Sex) {
  return WARNING_KCAL[sex] ?? WARNING_KCAL.unspecified;
}

/** Deficit beyond which the plan warns: 1,000 kcal a day or a quarter of maintenance, whichever is smaller. */
export const LARGE_DEFICIT_KCAL = 1000;
export const LARGE_DEFICIT_SHARE = 0.25;

export type FlagLevel = "note" | "warning" | "strong";

export interface NutritionFlag {
  id: string;
  level: FlagLevel;
  message: string;
}

export function bmiOf(weightKg: number, heightCm: number) {
  const m = heightCm / 100;
  return m > 0 ? weightKg / (m * m) : NaN;
}

/* ------------------------------------------------------------------ */
/* CDC BMI-for-age (2000 growth charts), ages 16 and 17.               */
/* LMS rows are copied from the CDC file bmiagerev.csv at these ages in months. */
/* ------------------------------------------------------------------ */

type Lms = readonly [months: number, l: number, m: number, s: number];

const CDC_LMS: Record<"male" | "female", readonly Lms[]> = {
  male: [
    [192.5, -2.039015385, 20.5576474, 0.134198323],
    [198.5, -1.993150137, 20.90294449, 0.1336202],
    [204.5, -1.949134561, 21.24247982, 0.13305669],
    [210.5, -1.908831065, 21.57417053, 0.132584784],
    [216.5, -1.874670324, 21.8958685, 0.132286382],
  ],
  female: [
    [192.5, -2.119156972, 20.45325617, 0.14909006],
    [198.5, -2.167044578, 20.6891237, 0.148349348],
    [204.5, -2.215737645, 20.90575839, 0.147723315],
    [210.5, -2.26238209, 21.10163241, 0.147323144],
    [216.5, -2.303687802, 21.27532239, 0.14726877],
  ],
};

function lmsAt(sex: "male" | "female", months: number) {
  const rows = CDC_LMS[sex];
  const t = Math.min(rows[rows.length - 1][0], Math.max(rows[0][0], months));
  for (let i = 0; i < rows.length - 1; i++) {
    const [m0, l0, mm0, s0] = rows[i];
    const [m1, l1, mm1, s1] = rows[i + 1];
    if (t <= m1) {
      const f = (t - m0) / (m1 - m0);
      return { l: l0 + (l1 - l0) * f, m: mm0 + (mm1 - mm0) * f, s: s0 + (s1 - s0) * f };
    }
  }
  const last = rows[rows.length - 1];
  return { l: last[1], m: last[2], s: last[3] };
}

function normalCdf(z: number) {
  // Abramowitz and Stegun 7.1.26. Error under 1.5e-7.
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const poly = ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
  const erf = 1 - poly * Math.exp(-x * x);
  return 0.5 * (1 + (z < 0 ? -erf : erf));
}

/** BMI-for-age percentile (0 to 100) for a 16- or 17-year-old, taking the middle of the birthday year. */
export function bmiForAgePercentile(bmi: number, age: number, sex: "male" | "female") {
  const { l, m, s } = lmsAt(sex, (age + 0.5) * 12);
  const z = ((bmi / m) ** l - 1) / (l * s);
  return normalCdf(z) * 100;
}

/** Unspecified sex uses the lower of the two percentiles, which is the chart that warns more. */
export function minorBmiPercentile(bmi: number, age: number, sex: Sex) {
  if (sex === "male" || sex === "female") return bmiForAgePercentile(bmi, age, sex);
  return Math.min(bmiForAgePercentile(bmi, age, "male"), bmiForAgePercentile(bmi, age, "female"));
}

/* ------------------------------------------------------------------ */
/* Flags                                                               */
/* ------------------------------------------------------------------ */

const fmt = (n: number) => Math.round(n).toLocaleString("en-US");

/** Flags about the goal weight on its own. Used when a goal weight is saved. */
export function goalWeightFlags(intake: Pick<Intake, "weightKg" | "heightCm" | "goalWeightKg" | "goal"> & Partial<Pick<Intake, "age" | "sex">>): NutritionFlag[] {
  const out: NutritionFlag[] = [];
  const goal = intake.goalWeightKg;
  if (!goal || !Number.isFinite(goal)) return out;
  const goalBmi = bmiOf(goal, intake.heightCm);
  const minor = intake.age != null && intake.age < 18;
  if (goal < intake.weightKg && Number.isFinite(goalBmi)) {
    if (minor) {
      const pct = minorBmiPercentile(goalBmi, intake.age as number, intake.sex ?? "unspecified");
      if (pct < 5) {
        out.push({
          id: "goal-bmi-low",
          level: "strong",
          message: `A goal weight of this size works out to a BMI of ${goalBmi.toFixed(1)}, under the 5th percentile for your age on the CDC growth charts, which is classed as underweight. Please talk to a doctor before aiming this low.`,
        });
      }
    } else if (goalBmi < 18.5) {
      out.push({
        id: "goal-bmi-low",
        level: goalBmi < 17 ? "strong" : "warning",
        message: `A goal weight of this size works out to a BMI of ${goalBmi.toFixed(1)}, which the World Health Organization classifies as underweight (under 18.5). BMI ignores muscle, so it isn't the whole picture, but consider a higher goal or ask a clinician what is healthy for you.`,
      });
    }
  }
  if (intake.goal === "fat_loss" && goal > intake.weightKg + 0.5) {
    out.push({ id: "goal-direction", level: "note", message: "Your goal weight is above your current weight, but your goal is fat loss. Check which one you meant." });
  }
  if (intake.goal === "muscle_gain" && goal < intake.weightKg - 0.5) {
    out.push({ id: "goal-direction", level: "note", message: "Your goal weight is below your current weight, but your goal is to build muscle. Check which one you meant." });
  }
  return out;
}

/** Everything worth telling the person about this plan. Safe to call on any stored plan. */
export function assessNutrition(intake: Intake, plan: Plan, units: Units): NutritionFlag[] {
  const flags: NutritionFlag[] = [];
  const target = plan.calorieTarget;
  const maintenance = plan.maintenanceCalories;
  const rate = plan.levers.weeklyRateKg;
  // A fat-loss goal counts even when a limit has held the pace at zero: the warning is about the choice.
  const losing = rate < -0.01 || intake.goal === "fat_loss";
  const minor = intake.age < 18;
  const line = warningLine(intake.sex);
  const bmi = bmiOf(intake.weightKg, intake.heightCm);
  const safeAlternative = (floor: number) => (maintenance > floor ? formatRate(((floor - maintenance) * 7) / 7700, units).toLowerCase() : "holding your weight");

  const requested = plan.calculation?.requestedCalories;
  if (requested != null && requested < SUPERVISION_KCAL && plan.calculation?.limit) {
    flags.push({
      id: "supervision-calculation",
      level: "strong",
      message: `The pace you asked for works out to about ${fmt(requested)} kcal a day. Eating that little needs a doctor's supervision, so the plan is set at ${fmt(target)} instead. A pace of about ${safeAlternative(Math.max(target, line))} keeps you at or above ${fmt(line)} kcal.`,
    });
  }

  if (!minor && target < line) {
    flags.push({
      id: "below-warning-line",
      level: target < SUPERVISION_KCAL + 1 ? "strong" : "warning",
      message: `${fmt(target)} kcal a day is below ${fmt(line)}, the lowest level generally advised without a doctor or dietitian watching. If you stay here, choose nutrient-dense food and check in with a clinician, especially if you feel dizzy, weak, or run down. ${maintenance > line ? `A pace of about ${safeAlternative(line)} would keep you at ${fmt(line)}.` : ""}`.trim(),
    });
  }

  const deficit = maintenance - target;
  if (deficit > Math.min(LARGE_DEFICIT_KCAL, maintenance * LARGE_DEFICIT_SHARE) && !flags.some((f) => f.id === "below-warning-line")) {
    flags.push({
      id: "large-deficit",
      level: "warning",
      message: `This plan eats about ${fmt(deficit)} kcal a day below your maintenance estimate. A gap that large is hard to sustain and raises the chance of losing muscle. A smaller gap is the safer way to the same place.`,
    });
  }

  if (plan.breakdown?.bmr && target < plan.breakdown.bmr && !minor) {
    flags.push({
      id: "below-bmr",
      level: "note",
      message: `This is below your estimated resting energy of about ${fmt(plan.breakdown.bmr)} kcal. That is an estimate and can be off by 10% either way, but eating this low for long is hard on training and recovery.`,
    });
  }

  if (!minor && losing && Number.isFinite(bmi) && bmi < 18.5) {
    flags.push({
      id: "bmi-low",
      level: bmi < 17 ? "strong" : "warning",
      message: `Your BMI is ${bmi.toFixed(1)}, which is in the underweight range (under 18.5). Losing more weight may not be healthy for you. BMI ignores muscle, so it isn't the whole picture. Please talk to a clinician before cutting calories, and consider maintenance instead.`,
    });
  }

  if (minor && losing && Number.isFinite(bmi)) {
    const pct = minorBmiPercentile(bmi, intake.age, intake.sex);
    if (pct < 85) {
      flags.push({
        id: "minor-bmi-for-age",
        level: "warning",
        message: `For your age, a BMI of ${bmi.toFixed(1)} is at about the ${Math.max(1, Math.round(pct))}th percentile on the CDC growth charts. Under the 85th is generally not considered above a healthy weight, so losing weight may not be needed. Consider maintenance and talk to a doctor first.`,
      });
    }
  }

  flags.push(...goalWeightFlags(intake));

  const perKg = plan.proteinG / intake.weightKg;
  if (perKg < 0.8) {
    flags.push({
      id: "protein-low",
      level: "warning",
      message: `Protein is ${plan.proteinG} g, about ${perKg.toFixed(1)} g per kg of body weight. That is under the 0.8 g/kg minimum that prevents deficiency. People who train usually do better at 1.6 g/kg or more.`,
    });
  } else if (perKg > 3) {
    flags.push({
      id: "protein-high",
      level: "note",
      message: `Protein is about ${perKg.toFixed(1)} g per kg of body weight, above the range studied for training. If you have kidney disease, check with a clinician first.`,
    });
  }

  const fatShare = target > 0 ? (plan.fatG * 9) / target : 0;
  const fatPerKg = plan.fatG / intake.weightKg;
  if (fatShare < 0.15) {
    flags.push({
      id: "fat-very-low",
      level: "strong",
      message: `Fat is only ${Math.round(fatShare * 100)}% of calories. Under 15% is below even short-term contest-prep ranges and can affect hormones and vitamin absorption. The usual healthy range is 20–35%.`,
    });
  } else if (fatShare < 0.2 || fatPerKg < 0.495) {
    flags.push({
      id: "fat-low",
      level: "warning",
      message: `Fat is ${Math.round(fatShare * 100)}% of calories (${fatPerKg.toFixed(1)} g per kg). The usual healthy range is 20–35%, and your body needs some fat for hormones and vitamins.`,
    });
  }

  if (plan.carbsG < 130) {
    flags.push({
      id: "carbs-low",
      level: "note",
      message: `Carbs are ${plan.carbsG} g, under the 130 g a day the brain's glucose use is based on. That is fine for a low-carb way of eating you chose on purpose, but you may feel it in hard training.`,
    });
  }

  return flags;
}

export const FLAG_ORDER: Record<FlagLevel, number> = { strong: 0, warning: 1, note: 2 };

export function sortedFlags(flags: NutritionFlag[]) {
  return [...flags].sort((a, b) => FLAG_ORDER[a.level] - FLAG_ORDER[b.level]);
}
