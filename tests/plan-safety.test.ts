import { describe, expect, it } from "vitest";
import { aggressiveGainMessage, applyMacroTargets, energyBreakdown, generatePlan, maintenanceFrom, buildPlan, rateBounds, recalculatePlanForIntake, recommendedGainKg } from "../src/lib/plan";
import { safeInternalPath } from "../src/lib/redirect";
import type { Intake } from "../src/lib/types";
import { kgToLb } from "../src/lib/units";

function intake(patch: Partial<Intake>): Intake {
  return {
    age: 30,
    sex: "female",
    heightCm: 160,
    weightKg: 60,
    goalWeightKg: null,
    experience: "intermediate",
    liftingDaysPerWeek: 3,
    liftingSessionMinutes: 45,
    cardioMinutesPerWeek: 0,
    averageSteps: 4000,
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
    priorities: ["faster"],
    ...patch,
  };
}

function text(plan: { explanation: string[]; warnings: string[] }) {
  return [...plan.explanation, ...plan.warnings].join(" ");
}

describe("plan safety", () => {
  it("replaces obsolete macro and pace explanations on manual edits", () => {
    const body = intake({});
    const plan = applyMacroTargets(body, generatePlan(body), { proteinG: 116, carbsG: 200, fatG: 50 });
    expect(plan.explanation.join(" ")).not.toMatch(/Protein is set at|Eating /);
    expect(plan.explanation.join(" ")).toContain("116 g protein");
  });
  it("keeps a 16-year-old at the guideline floor without a muscle-protection claim", () => {
    const plan = generatePlan(intake({ age: 16, sex: "female", heightCm: 150, weightKg: 45, goalWeightKg: 42 }));
    // The guideline floor never rises above maintenance, so a very small teen holds weight instead of gaining.
    expect(plan.calorieTarget).toBeGreaterThanOrEqual(Math.min(1800, Math.floor(plan.maintenanceCalories / 10) * 10 - 10));
    expect(plan.calorieTarget).toBeLessThanOrEqual(Math.ceil(plan.maintenanceCalories / 10) * 10);
    expect(plan.proteinG).toBeGreaterThanOrEqual(0);
    expect(plan.carbsG).toBeGreaterThanOrEqual(0);
    expect(plan.fatG).toBeGreaterThanOrEqual(0);
    expect(text(plan)).not.toMatch(/protects muscle|favors muscle/i);
    if (plan.levers.weeklyRateKg < 0) expect(kgToLb(Math.abs(plan.levers.weeklyRateKg))).toBeLessThanOrEqual(1.05);
    expect(text(plan)).toMatch(/Before 18/);
  });

  it("uses the higher guideline floor for a 16-year-old male and for unspecified sex", () => {
    const big = { heightCm: 182, weightKg: 80, activityLevel: "active" as const, averageSteps: 9000 };
    const male = generatePlan(intake({ age: 16, sex: "male", ...big }));
    const unspecified = generatePlan(intake({ age: 17, sex: "unspecified", ...big }));
    expect(male.maintenanceCalories).toBeGreaterThan(2450);
    expect(male.calorieTarget).toBeGreaterThanOrEqual(2400);
    expect(unspecified.calorieTarget).toBeGreaterThanOrEqual(2400);
    // A smaller teen's floor stops at maintenance.
    const small = generatePlan(intake({ age: 16, sex: "male", heightCm: 160, weightKg: 55 }));
    expect(small.calorieTarget).toBeGreaterThanOrEqual(Math.floor(small.maintenanceCalories / 10) * 10 - 10);
  });

  it("does not emit negative macros when a heavy adult is pushed to a very low target", () => {
    const body = intake({ age: 30, sex: "male", heightCm: 180, weightKg: 200, goalWeightKg: 120, priorities: [] });
    const seeded = generatePlan(body);
    const plan = buildPlan(body, { ...seeded.levers, weeklyRateKg: -5 });
    expect(plan.proteinG).toBeGreaterThanOrEqual(0);
    expect(plan.carbsG).toBeGreaterThanOrEqual(0);
    expect(plan.fatG).toBeGreaterThanOrEqual(0);
    const kcal = plan.proteinG * 4 + plan.carbsG * 4 + plan.fatG * 9;
    expect(Math.abs(kcal - plan.calorieTarget)).toBeLessThan(30);
    expect(text(plan)).not.toMatch(/protects muscle|favors muscle/i);
  });

  it("counts steps and the activity-level factor once", () => {
    const body = intake({ age: 30, activityLevel: "very_active", weightKg: 80 });
    const low = energyBreakdown(body, { stepTarget: 3000, cardioMinutesPerWeek: 0, liftingDays: 0 });
    const high = energyBreakdown(body, { stepTarget: 20000, cardioMinutesPerWeek: 0, liftingDays: 0 });
    expect(low.steps > 0 && low.lifestyle > 0).toBe(false);
    expect(high.steps > 0 && high.lifestyle > 0).toBe(false);
    expect(low.steps + low.lifestyle).toBeGreaterThan(0);
    expect(maintenanceFrom(high)).toBeGreaterThan(maintenanceFrom(low));
  });

  it("allows a faster gain up to 2.5 lb/week while keeping the recommendation conservative", () => {
    const body = intake({ goal: "muscle_gain", weightKg: 60, priorities: [] });
    expect(kgToLb(rateBounds(body).maxGain)).toBeCloseTo(2.5, 5);
    expect(kgToLb(recommendedGainKg(body))).toBeLessThan(1);
    expect(aggressiveGainMessage(body, { weight: "lb", height: "imperial" })).toMatch(/fat.*without a proportional increase in muscle or strength/i);
    const tooFast = buildPlan(body, { ...generatePlan(body).levers, weeklyRateKg: 5 }, { chosen: true });
    expect(kgToLb(tooFast.levers.weeklyRateKg)).toBeLessThanOrEqual(2.5);
    expect(text(tooFast)).toMatch(/2\.5 lb\/week gain limit/i);
    const tooManyMacros = applyMacroTargets(body, generatePlan(body), { proteinG: 500, carbsG: 800, fatG: 300 });
    expect(kgToLb(tooManyMacros.levers.weeklyRateKg)).toBeLessThanOrEqual(2.5);
  });

  it("recalculates changed body details without replacing saved plan levers", () => {
    const before = intake({ goal: "muscle_gain", weightKg: 60, activityLevel: "light", priorities: [] });
    const plan = buildPlan(before, { weeklyRateKg: 0.4, stepTarget: 9250, cardioMinutesPerWeek: 80, liftingDays: 4 }, { chosen: true });
    const after = { ...before, age: 31, weightKg: 68, heightCm: 165, activityLevel: "moderate" as const };
    const updated = recalculatePlanForIntake(before, after, plan, { weight: "lb", height: "imperial" });
    expect(updated.levers.stepTarget).toBe(plan.levers.stepTarget);
    expect(updated.levers.cardioMinutesPerWeek).toBe(80);
    expect(updated.levers.liftingDays).toBe(4);
    expect(updated.levers.weeklyRateKg).toBeCloseTo(plan.levers.weeklyRateKg, 2);
    expect(updated.maintenanceCalories).not.toBe(plan.maintenanceCalories);
  });

  it("preserves user-set macros when profile estimates are refreshed", () => {
    const before = intake({ goal: "muscle_gain", priorities: [] });
    const custom = applyMacroTargets(before, generatePlan(before), { proteinG: 143, carbsG: 278, fatG: 71 });
    const after = { ...before, weightKg: 65 };
    const updated = recalculatePlanForIntake(before, after, custom, { weight: "lb", height: "imperial" });
    expect(updated.macrosCustomized).toBe(true);
    expect([updated.proteinG, updated.carbsG, updated.fatG]).toEqual([143, 278, 71]);
  });
});

describe("safe internal paths", () => {
  it("allows an in-app path and rejects an escaped host", () => {
    expect(safeInternalPath("/today", "/login")).toBe("/today");
    expect(safeInternalPath("/settings?tab=plan", "/login")).toBe("/settings?tab=plan");
    expect(safeInternalPath("//evil.example", "/today")).toBe("/today");
    expect(safeInternalPath("/\\evil.example", "/today")).toBe("/today");
    expect(safeInternalPath("/%5Cevil.example", "/today")).toBe("/today");
    expect(safeInternalPath("https://evil.example", "/today")).toBe("/today");
  });
});
