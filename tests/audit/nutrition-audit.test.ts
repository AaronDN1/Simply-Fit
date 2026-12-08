/**
 * Nutrition engine regression tests, grown from the Phase 0 reproductions.
 *
 * Each block was an expected failure (`it.fails`) in Phase 0 and now asserts the corrected behavior
 * across a grid of 40,320 synthetic profiles. The grid stays inside the limits onboarding allows
 * (age 16–90, 120–230 cm, 90–400 lb), and a few tests deliberately go beyond them.
 */
import { describe, expect, it, vi } from "vitest";

// The grid tests generate tens of thousands of plans. They take far longer than the default 5 s limit under parallel load.
vi.setConfig({ testTimeout: 120_000 });
import {
  applyMacroTargets,
  buildPlan,
  cardioShare,
  defaultLevers,
  energyBreakdown,
  generatePlan,
  guidelineCalorieFloor,
  KCAL_PER_KG,
  maintenanceFrom,
  minimumCalorieTarget,
  paceOptions,
  rebuildPlan,
  usesMinorPlanLimits,
} from "../../src/lib/plan";
import { assessNutrition, bmiForAgePercentile, SUPERVISION_KCAL, warningLine } from "../../src/lib/nutrition-policy";
import { projectGoal } from "../../src/lib/stats";
import { kgToLb, lbToKg } from "../../src/lib/units";
import type { ActivityLevel, Goal, Intake, Plan, Priority, Profile, Settings, Sex } from "../../src/lib/types";

const LB: Settings["units"] = { weight: "lb", height: "imperial" };
const KG: Settings["units"] = { weight: "kg", height: "metric" };

function intake(patch: Partial<Intake>): Intake {
  return {
    age: 30,
    sex: "male",
    heightCm: 178,
    weightKg: 80,
    goalWeightKg: null,
    experience: "intermediate",
    liftingDaysPerWeek: 3,
    liftingSessionMinutes: 60,
    cardioMinutesPerWeek: 0,
    averageSteps: 5000,
    sleepHours: 7,
    activityLevel: "sedentary",
    equipment: "full_gym",
    trainingStyle: "general",
    dietaryPreferences: [],
    allergies: "",
    mealStructure: "three_meals",
    goal: "fat_loss",
    customGoal: "",
    weeklyRateKg: 0,
    priorities: [],
    ...patch,
  };
}

function grid(): Intake[] {
  const ages = [16, 17, 18, 30, 50, 70, 90];
  const sexes: Sex[] = ["female", "male", "unspecified"];
  const heights = [150, 165, 180, 200];
  const weights = [45, 60, 80, 110, 140, lbToKg(400)];
  const activity: ActivityLevel[] = ["sedentary", "light", "moderate", "active", "very_active"];
  const goals: Goal[] = ["fat_loss", "muscle_gain", "maintenance", "recomp"];
  const steps = [3000, 10000];
  const priorities: Priority[][] = [[], ["faster"]];
  const out: Intake[] = [];
  for (const age of ages)
    for (const sex of sexes)
      for (const heightCm of heights)
        for (const weightKg of weights)
          for (const activityLevel of activity)
            for (const goal of goals)
              for (const averageSteps of steps)
                for (const p of priorities) out.push(intake({ age, sex, heightCm, weightKg, activityLevel, goal, averageSteps, priorities: p }));
  return out;
}

function shown(kg: number, units: Settings["units"]) {
  return units.weight === "lb" ? Number(kgToLb(kg).toFixed(1)) : Number(kg.toFixed(2));
}

function planText(plan: { explanation: string[]; warnings: string[] }) {
  return [...plan.explanation, ...plan.warnings].join(" ");
}

const PROFILES = grid();
const DIRECTIONAL = PROFILES.filter((p) => p.goal === "fat_loss" || p.goal === "muscle_gain");
const ADULTS = PROFILES.filter((p) => !usesMinorPlanLimits(p.age));
const MINORS = PROFILES.filter((p) => usesMinorPlanLimits(p.age));

describe("pace options in onboarding", () => {
  it("the 400 lb case is in order, and nothing is above the 2 lb/week cap", () => {
    const body = intake({ weightKg: lbToKg(400), heightCm: 183, age: 35 });
    const lbs = paceOptions(body).map((o) => shown(o.kgPerWeek, LB));
    expect(lbs.length).toBeGreaterThan(1);
    expect([...lbs].sort((a, b) => a - b)).toEqual(lbs);
    expect(new Set(lbs).size).toBe(lbs.length);
    expect(Math.max(...lbs)).toBeLessThanOrEqual(2);
  });

  it("options are strictly increasing as displayed, in lb and kg, for every profile", () => {
    const broken = DIRECTIONAL.flatMap((p) =>
      [LB, KG].flatMap((units) => {
        const values = paceOptions(p).map((o) => shown(o.kgPerWeek, units));
        return values.every((v, i) => i === 0 || v > values[i - 1]) ? [] : [{ age: p.age, kg: p.weightKg, goal: p.goal, units: units.weight, values }];
      }),
    );
    expect(broken).toEqual([]);
  });

  it("every directional profile gets at least one option unless it has no room to lose", () => {
    const empty = DIRECTIONAL.filter((p) => paceOptions(p).length === 0);
    for (const p of empty) {
      expect(p.goal).toBe("fat_loss");
      expect(generatePlan(p).levers.weeklyRateKg).toBeGreaterThan(-0.05);
    }
  });

  it("for ages 16–17, no fat-loss option is above 1 lb/week", () => {
    const over = MINORS.filter((p) => p.goal === "fat_loss").filter((p) => paceOptions(p).some((o) => kgToLb(o.kgPerWeek) > 1.0001));
    expect(over).toEqual([]);
  });

  it("for adults, no fat-loss option is above 2 lb/week", () => {
    const over = ADULTS.filter((p) => p.goal === "fat_loss").filter((p) => paceOptions(p).some((o) => kgToLb(o.kgPerWeek) > 2.0001));
    expect(over).toEqual([]);
  });

  it("the pace a user picks is the pace the generated plan uses", () => {
    const mismatched = DIRECTIONAL.flatMap((p) =>
      paceOptions(p).flatMap((o) => {
        const plan = generatePlan({ ...p, weeklyRateKg: o.kgPerWeek, priorities: [] });
        const direction = p.goal === "fat_loss" ? -1 : 1;
        return Math.abs(plan.levers.weeklyRateKg - direction * o.kgPerWeek) > 0.02 ? [{ kg: p.weightKg, age: p.age, label: o.label, picked: o.kgPerWeek, got: plan.levers.weeklyRateKg }] : [];
      }),
    );
    expect(mismatched).toEqual([]);
  });
});

describe("generated plan invariants", () => {
  it("calories and macros agree within rounding for every generated plan", () => {
    const off = PROFILES.map((p) => generatePlan(p)).filter((plan) => Math.abs(plan.proteinG * 4 + plan.carbsG * 4 + plan.fatG * 9 - plan.calorieTarget) > 15);
    expect(off).toHaveLength(0);
  });

  it("the stated weekly pace matches the calorie gap from raw maintenance", () => {
    const off = PROFILES.filter((p) => {
      const plan = generatePlan(p);
      const raw = maintenanceFrom(energyBreakdown(p, plan.levers));
      return Math.abs(plan.levers.weeklyRateKg - ((plan.calorieTarget - raw) * 7) / KCAL_PER_KG) > 0.011;
    });
    expect(off).toHaveLength(0);
  });

  it("a recommended adult plan stays at or above its warning line unless maintenance itself is lower", () => {
    const below = ADULTS.filter((p) => {
      const plan = generatePlan(p);
      const floor = Math.min(warningLine(p.sex), Math.floor(plan.maintenanceCalories / 10) * 10 - 10);
      return plan.calorieTarget < floor;
    });
    expect(below).toHaveLength(0);
  });

  it("no plan, recommended or chosen, goes below the 800 kcal supervision line or contains a non-finite number", () => {
    const rates = [-2, -0.8, 0, 0.4];
    const bad = PROFILES.filter((_, i) => i % 7 === 0).flatMap((p) =>
      rates.flatMap((rate) => {
        const levers = { ...defaultLevers(p), weeklyRateKg: rate };
        return [buildPlan(p, levers, {}), buildPlan(p, levers, { chosen: true })].flatMap((plan) => {
          const values = [plan.calorieTarget, plan.proteinG, plan.carbsG, plan.fatG, plan.levers.weeklyRateKg, plan.maintenanceCalories];
          const broken = values.some((v) => !Number.isFinite(v)) || plan.calorieTarget < SUPERVISION_KCAL || plan.proteinG < 0 || plan.carbsG < 0 || plan.fatG < 0;
          return broken ? [{ p, rate, plan: plan.calorieTarget }] : [];
        });
      }),
    );
    expect(bad).toEqual([]);
  }, 60_000);

  it("ages 16–17 stay within 1 lb/week and the guideline floor, recommended or chosen, even at the activity extremes", () => {
    const levers = [
      { stepTarget: 20000, cardioMinutesPerWeek: 420, liftingDays: 7 },
      { stepTarget: 3000, cardioMinutesPerWeek: 0, liftingDays: 0 },
    ];
    const bad = MINORS.flatMap((p) =>
      levers.flatMap((l) =>
        [false, true].flatMap((chosen) => {
          const plan = buildPlan({ ...p, liftingSessionMinutes: 90 }, { ...l, weeklyRateKg: -5 }, { chosen });
          const tooFast = kgToLb(-plan.levers.weeklyRateKg) > 1.01;
          // The guideline floor stops at maintenance, so a small teen is never pushed into a surplus by it.
          const belowFloor = plan.calorieTarget < Math.min(guidelineCalorieFloor(p.age, p.sex), Math.floor(plan.maintenanceCalories / 10) * 10 - 10);
          const surplus = p.goal === "fat_loss" && plan.levers.weeklyRateKg > 0.02;
          return tooFast || belowFloor || surplus ? [{ p, chosen, plan: plan.calorieTarget, maintenance: plan.maintenanceCalories }] : [];
        }),
      ),
    );
    expect(bad).toHaveLength(0);
  }, 60_000);
});

describe("adolescent limits at the engine level", () => {
  const teen = intake({ age: 16, sex: "male", heightCm: 200, weightKg: 180, activityLevel: "very_active", liftingSessionMinutes: 180, goal: "fat_loss" });
  const extreme = { stepTarget: 25000, cardioMinutesPerWeek: 600, liftingDays: 7, weeklyRateKg: -0.45 };

  it("needs inputs outside the UI limits to reach the 7,000 kcal ceiling", () => {
    const maintenance = maintenanceFrom(energyBreakdown({ ...teen, cardioKind: "other" }, extreme));
    expect(maintenance).toBeGreaterThan(7500);
  });

  it("the 7,000 kcal ceiling never pushes a 16-year-old past 1 lb/week", () => {
    for (const chosen of [false, true]) {
      const plan = buildPlan({ ...teen, cardioKind: "other" }, extreme, { chosen });
      expect(kgToLb(-plan.levers.weeklyRateKg)).toBeLessThanOrEqual(1.01);
    }
  });

  it("the explanation only claims the 1 lb/week limit when it holds", () => {
    const plan = buildPlan({ ...teen, cardioKind: "other" }, extreme);
    const claims = /loss stays within 1 lb a week/.test(planText(plan));
    const exceeds = kgToLb(-plan.levers.weeklyRateKg) > 1.01;
    expect(claims && exceeds).toBe(false);
  });

  it("manual macros cannot set a 16-year-old below the guideline floor in the engine", () => {
    const body = intake({ age: 16, sex: "female", heightCm: 160, weightKg: 55 });
    const plan = applyMacroTargets(body, generatePlan(body), { proteinG: 100, carbsG: 100, fatG: 30 });
    expect(plan.calorieTarget).toBeGreaterThanOrEqual(Math.min(guidelineCalorieFloor(16, "female"), Math.floor(plan.maintenanceCalories / 10) * 10 - 10));
    expect(plan.calculation?.limit).not.toBeNull();
    expect(planText(plan)).toMatch(/Before 18/);
  });

  it("the macro editor's minimum agrees with the engine", () => {
    const body = intake({ age: 16, sex: "female", heightCm: 160, weightKg: 55 });
    const plan = generatePlan(body);
    expect(minimumCalorieTarget(body, plan.maintenanceCalories)).toBeGreaterThanOrEqual(Math.min(1800, Math.floor(plan.maintenanceCalories / 10) * 10 - 10));
  });

  it("a very small teen who wants fat loss holds weight; the guideline floor never forces a surplus", () => {
    const small = intake({ age: 16, sex: "female", heightCm: 152, weightKg: 41, goal: "fat_loss", activityLevel: "light" });
    for (const chosen of [false, true]) {
      const plan = buildPlan(small, defaultLevers(small), { chosen });
      expect(plan.maintenanceCalories).toBeLessThan(1800);
      expect(plan.levers.weeklyRateKg).toBeLessThanOrEqual(0.02);
      expect(plan.calorieTarget).toBeLessThanOrEqual(Math.ceil(plan.maintenanceCalories / 10) * 10);
    }
  });

  it("a teen with a maintenance above the guideline floor still cannot go under it", () => {
    const teen2 = intake({ age: 16, sex: "female", heightCm: 175, weightKg: 75, goal: "fat_loss", activityLevel: "active" });
    const plan = buildPlan(teen2, { ...defaultLevers(teen2), weeklyRateKg: -5 }, { chosen: true });
    expect(plan.maintenanceCalories).toBeGreaterThan(2200);
    expect(plan.calorieTarget).toBeGreaterThanOrEqual(1800);
    expect(kgToLb(-plan.levers.weeklyRateKg)).toBeLessThanOrEqual(1.01);
  });
});

describe("adult calorie policy: calculate exactly, limit in the open", () => {
  const small = intake({ age: 45, sex: "female", heightCm: 155, weightKg: 55, activityLevel: "sedentary", averageSteps: 3000 });
  const asked = { ...defaultLevers(small), stepTarget: 3000, cardioMinutesPerWeek: 0, liftingDays: 0, weeklyRateKg: -2 };

  it("no recommended adult plan sits on the old 1,000 kcal floor", () => {
    const floored = ADULTS.filter((p) => generatePlan(p).calorieTarget <= 1000 && generatePlan(p).maintenanceCalories > 1100);
    expect(floored).toHaveLength(0);
  });

  it("a recommended plan holds at the warning line and says what the math gave", () => {
    const plan = buildPlan(small, asked);
    expect(plan.calorieTarget).toBeGreaterThanOrEqual(1200);
    expect(plan.calculation?.limit).toBe("warning-line");
    expect(plan.calculation?.requestedCalories).toBeLessThan(plan.calorieTarget);
    expect(planText(plan)).toMatch(/works out to/);
  });

  it("a chosen plan may sit between 800 and the warning line, with a warning that names the line", () => {
    const levers = { ...asked, weeklyRateKg: -0.3 };
    const plan = buildPlan(small, levers, { chosen: true });
    const maintenance = maintenanceFrom(energyBreakdown(small, levers));
    const expected = Math.round((maintenance - (0.3 * KCAL_PER_KG) / 7) / 10) * 10;
    expect(plan.calorieTarget).toBe(expected);
    expect(plan.calorieTarget).toBeGreaterThanOrEqual(800);
    expect(plan.calorieTarget).toBeLessThan(1200);
    expect(plan.calculation?.limit).toBeNull();
    expect(assessNutrition(small, plan, LB).some((f) => f.id === "below-warning-line")).toBe(true);
  });

  it("a request under 800 kcal is never set as a plan; the calculation is shown with a supervision message", () => {
    const plan = buildPlan(small, asked, { chosen: true });
    expect(plan.calorieTarget).toBe(800);
    expect(plan.calculation?.requestedCalories).toBeLessThan(800);
    expect(plan.calculation?.limit).toBe("supervision");
    expect(plan.levers.weeklyRateKg).toBeGreaterThan(asked.weeklyRateKg);
    const flags = assessNutrition(small, plan, LB);
    expect(flags.find((f) => f.id === "supervision-calculation")?.level).toBe("strong");
    expect(planText(plan)).toMatch(/supervision/);
  });

  it("re-reading a saved plan (My plan opening, a unit change) keeps its calories, for every profile", () => {
    const drift = PROFILES.filter((_, i) => i % 5 === 0).flatMap((p) => {
      const saved = JSON.parse(JSON.stringify(generatePlan(p))) as Plan;
      const again = rebuildPlan(p, saved, LB);
      return again.calorieTarget === saved.calorieTarget ? [] : [{ p, saved: saved.calorieTarget, again: again.calorieTarget }];
    });
    expect(drift).toEqual([]);
  }, 60_000);

  it("the unspecified-sex warning line is the higher one", () => {
    expect(warningLine("unspecified")).toBe(1500);
    expect(warningLine("female")).toBe(1200);
    expect(warningLine("male")).toBe(1500);
  });
});

describe("macro editing", () => {
  it("a zero-protein manual plan carries a protein warning", () => {
    const body = intake({});
    const plan = applyMacroTargets(body, generatePlan(body), { proteinG: 0, carbsG: 500, fatG: 60 });
    expect(planText(plan)).toMatch(/protein/i);
    expect(plan.warnings.length).toBeGreaterThan(0);
  });

  it("a zero-fat manual plan carries a fat warning", () => {
    const body = intake({});
    const plan = applyMacroTargets(body, generatePlan(body), { proteinG: 180, carbsG: 300, fatG: 0 });
    expect(plan.warnings.join(" ")).toMatch(/fat/i);
  });

  it("non-finite macro input becomes zero instead of poisoning the plan", () => {
    const body = intake({});
    const plan = applyMacroTargets(body, generatePlan(body), { proteinG: Number.NaN, carbsG: 200, fatG: Number.POSITIVE_INFINITY });
    for (const v of [plan.calorieTarget, plan.proteinG, plan.carbsG, plan.fatG, plan.levers.weeklyRateKg]) expect(Number.isFinite(v)).toBe(true);
  });
});

describe("goal timeline", () => {
  const body = intake({ weightKg: 100, goalWeightKg: 90 });
  const plan = generatePlan(body);
  const profileFor = (i: Intake, p: Plan) => ({ intake: i, plan: p }) as unknown as Profile;

  it("the plan stores no timeline that a later goal-weight change could leave stale", () => {
    expect(planText(plan)).not.toMatch(/reach your goal weight/);
  });

  it("projectGoal follows a goal weight changed later, from the same starting weight", () => {
    const near = projectGoal(profileFor(body, plan), []);
    const far = projectGoal(profileFor({ ...body, goalWeightKg: 80 }, plan), []);
    expect(near && !near.reached && near.weeks).toBeTruthy();
    expect(far && !far.reached && far.weeks).toBeGreaterThan((near && !near.reached && near.weeks) || 0);
  });
});

describe("cardio is not counted twice", () => {
  const body = intake({ averageSteps: 10000, cardioMinutesPerWeek: 210 });
  const levers = { stepTarget: 10000, cardioMinutesPerWeek: 210, liftingDays: 3 };

  it("walking and running add nothing beyond steps, other cardio adds in full, older accounts count half", () => {
    const steps = energyBreakdown({ ...body, cardioKind: "steps" }, levers).cardio;
    const other = energyBreakdown({ ...body, cardioKind: "other" }, levers).cardio;
    const legacy = energyBreakdown(body, levers).cardio;
    expect(steps).toBe(0);
    expect(other).toBeGreaterThan(0);
    expect(legacy).toBeCloseTo(other / 2, 6);
    expect(cardioShare(undefined)).toBe(0.5);
  });

  it("the explanation says why", () => {
    const plan = buildPlan({ ...body, cardioKind: "steps" }, defaultLevers({ ...body, cardioKind: "steps" }));
    expect(planText(plan)).toMatch(/already count/);
  });
});

describe("warnings", () => {
  const flagsFor = (i: Intake, rate: number, chosen = true) => {
    const plan = buildPlan(i, { ...defaultLevers(i), weeklyRateKg: rate }, { chosen });
    return { plan, flags: assessNutrition(i, plan, LB) };
  };

  it("an underweight adult choosing fat loss gets a warning, and fat loss stays available", () => {
    const body = intake({ sex: "female", heightCm: 170, weightKg: 48, age: 28 });
    const { plan, flags } = flagsFor(body, -0.2);
    expect(flags.find((f) => f.id === "bmi-low")?.level).toBe("strong");
    expect(plan.levers.weeklyRateKg).toBeLessThan(0);
  });

  it("a goal weight under a BMI of 18.5 warns", () => {
    const body = intake({ sex: "female", heightCm: 165, weightKg: 62, goalWeightKg: 45 });
    expect(flagsFor(body, -0.3).flags.some((f) => f.id === "goal-bmi-low")).toBe(true);
  });

  it("a 16-year-old at a typical BMI who chooses fat loss gets the CDC BMI-for-age warning", () => {
    const body = intake({ age: 16, sex: "female", heightCm: 165, weightKg: 58 });
    const { flags } = flagsFor(body, -0.3);
    expect(flags.some((f) => f.id === "minor-bmi-for-age")).toBe(true);
  });

  it("a 16-year-old above the 85th percentile does not get that warning", () => {
    const body = intake({ age: 16, sex: "male", heightCm: 175, weightKg: 100 });
    expect(flagsFor(body, -0.3).flags.some((f) => f.id === "minor-bmi-for-age")).toBe(false);
  });

  it("the CDC table reproduces the published 85th percentile cut-offs", () => {
    expect(bmiForAgePercentile(24.58, 16, "male")).toBeCloseTo(85, 0);
    expect(bmiForAgePercentile(25.31, 17, "male")).toBeCloseTo(85, 0);
    expect(bmiForAgePercentile(24.94, 16, "female")).toBeCloseTo(85, 0);
    expect(bmiForAgePercentile(20.9, 16, "male")).toBeCloseTo(50, 0);
  });

  it("a large deficit warns even above the warning line", () => {
    const body = intake({ weightKg: 140, heightCm: 180, activityLevel: "active", averageSteps: 12000 });
    const { flags, plan } = flagsFor(body, -0.9);
    expect(plan.calorieTarget).toBeGreaterThan(1500);
    expect(flags.some((f) => f.id === "large-deficit")).toBe(true);
  });

  it("an ordinary recommended plan carries no warning or strong flag", () => {
    const quiet = [intake({}), intake({ sex: "female", weightKg: 65, heightCm: 165 }), intake({ goal: "maintenance" }), intake({ goal: "muscle_gain" })].map((i) => assessNutrition(i, generatePlan(i), LB).filter((f) => f.level !== "note"));
    expect(quiet).toEqual([[], [], [], []]);
  });

  it("recommended plans across the grid rarely warn about anything but BMI or macros that the person's size forces", () => {
    const loud = ADULTS.filter((p) => p.goal !== "fat_loss" && p.goal !== "recomp").flatMap((p) =>
      assessNutrition(p, generatePlan(p), LB).filter((f) => f.level !== "note" && !["protein-low", "fat-low", "fat-very-low", "below-warning-line"].includes(f.id)),
    );
    expect(loud).toEqual([]);
  });
});
