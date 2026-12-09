"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import posthog from "posthog-js";
import { ArrowLeft, ArrowRight, CalendarDays, Dumbbell, HeartPulse, Leaf, Mountain, Scale, Sparkles, Target, Timer, TrendingDown, TrendingUp, Utensils, Zap } from "lucide-react";
import { Logo } from "@/components/logo";
import { DayScale, DietPicks, Instrument, InstrumentRow, MealRhythm, PaceCards, ScaleSlider } from "@/components/app/intake-ui";
import { Button } from "@/components/ui/button";
import { Choices, Field, Input, Segmented, Textarea, UnitInput } from "@/components/ui/field";
import { useStore } from "@/lib/store";
import type { Goal, Intake, Plan, Priority, Settings } from "@/lib/types";
import { ADULT_AGE } from "@/lib/legal";
import { onboardingBodyError } from "@/lib/onboarding-body";
import { aggressiveGainMessage, exceedsRecommendedGain, GOAL_LABEL, generatePlan, paceOptions, rateBounds, recommendedGainLabel, recommendedLossLabel, usesMinorPlanLimits } from "@/lib/plan";
import { kgToLb, lbToKg } from "@/lib/units";
import { clamp, round } from "@/lib/utils";
import { NutritionNotices } from "@/components/app/nutrition-notices";
import { recommendedSplit, EQUIPMENT_LABEL } from "@/lib/workouts";
import { useToast } from "@/components/ui/toast";
import { PlanCards, startPaidCheckout } from "@/components/billing/plan-cards";
import { accountTier, type AccountTier } from "@/lib/billing";
import { accessToken, authMode } from "@/lib/auth";

type Draft = Omit<Intake, "age" | "heightCm" | "weightKg"> & { age: number | ""; heightCm: number | ""; weightKg: number | "" };

const DEFAULT: Draft = {
  age: "",
  sex: "unspecified",
  heightCm: "",
  weightKg: "",
  goalWeightKg: null,
  experience: "intermediate",
  liftingDaysPerWeek: 3,
  liftingSessionMinutes: 60,
  cardioMinutesPerWeek: 60,
  cardioKind: "steps",
  averageSteps: 7000,
  sleepHours: 7.5,
  activityLevel: "light",
  equipment: "full_gym",
  trainingStyle: "general",
  dietaryPreferences: [],
  allergies: "",
  mealStructure: "three_plus_snacks",
  goal: "fat_loss",
  customGoal: "",
  weeklyRateKg: 0,
  priorities: [],
};

const STEPS = [
  { key: "goal", title: "What are you working toward?", sub: "Pick the one that matters most right now. You can change it anytime." },
  { key: "body", title: "A little about you", sub: "Used to estimate how much energy your body uses. Only age, height, and weight are needed." },
  { key: "training", title: "How do you train now?", sub: "Your real routine, not the ideal one. We'll build from here." },
  { key: "activity", title: "Activity and sleep", sub: "Rough numbers are fine. If you have a phone or watch, its averages are perfect." },
  { key: "food", title: "How do you like to eat?", sub: "So suggestions fit your life. Skip anything that doesn't apply." },
  { key: "pace", title: "Your pace and priorities", sub: "Tell us what matters so the plan feels doable, not punishing." },
] as const;

const GOALS: { value: Goal; label: string; description: string; icon: React.ReactNode }[] = [
  { value: "fat_loss", label: "Lose fat", description: "Lean out while keeping strength", icon: <TrendingDown className="size-4" /> },
  { value: "muscle_gain", label: "Build muscle", description: "Gain size and strength steadily", icon: <TrendingUp className="size-4" /> },
  { value: "recomp", label: "Recomposition", description: "Lose fat and build muscle slowly", icon: <Scale className="size-4" /> },
  { value: "maintenance", label: "Maintain", description: "Hold weight, keep habits", icon: <Leaf className="size-4" /> },
  { value: "endurance", label: "Endurance", description: "Run, ride, or swim better", icon: <Mountain className="size-4" /> },
  { value: "general_health", label: "General health", description: "Feel better and move more", icon: <HeartPulse className="size-4" /> },
  { value: "custom", label: "Something else", description: "Describe it in your words", icon: <Target className="size-4" /> },
];

const DIETS = ["Vegetarian", "Vegan", "Pescatarian", "Halal", "Kosher", "Gluten-free", "Dairy-free", "Lower carb"];

export default function OnboardingPage() {
  const router = useRouter();
  const toast = useToast();
  const { data, updateProfile, actor } = useStore();
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState(1);
  const [d, setD] = useState<Draft>(() => (data.profile.intake ? { ...DEFAULT, ...data.profile.intake } : DEFAULT));
  const [units, setUnits] = useState<Settings["units"]>(data.profile.settings.units);
  const [error, setError] = useState<string | null>(null);
  const [building, setBuilding] = useState(false);
  const [skipped, setSkipped] = useState<Set<string>>(() => new Set());
  const [readyPlan, setReadyPlan] = useState<Plan | null>(null);
  const [choosingPlan, setChoosingPlan] = useState(false);
  const [planBusy, setPlanBusy] = useState<string | null>(null);
  const savingPlan = useRef(false);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((s) => ({ ...s, [k]: v }));
  const toggle = <T extends string>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  function validate(draft: Draft) {
    if (step === 1) return onboardingBodyError(draft);
    if (step === 0 && draft.goal === "custom" && !draft.customGoal.trim()) return "Tell us a little about your goal, or pick one above.";
    return null;
  }

  function go(delta: number, skip = false) {
    if (delta > 0 && !skip) {
      const e = validate(d);
      if (e) return setError(e);
      setSkipped((current) => {
        const next = new Set(current);
        next.delete(STEPS[step].key);
        return next;
      });
    }
    if (delta > 0 && skip) setSkipped((current) => new Set(current).add(STEPS[step].key));
    setError(null);
    setDir(delta);
    if (step + delta >= STEPS.length) return finish();
    setStep((s) => Math.max(0, s + delta));
  }

  async function finish() {
    if (savingPlan.current) return;
    const error = onboardingBodyError(d);
    if (error) {
      setStep(1);
      setError(error);
      return;
    }
    savingPlan.current = true;
    setBuilding(true);
    try {
      const intake: Intake = { ...d, age: Number(d.age), heightCm: Number(d.heightCm), weightKg: Number(d.weightKg), bodyConfirmed: true };
      const plan = generatePlan(intake, units);
      const split = recommendedSplit(intake, plan.levers.liftingDays);
      await updateProfile((p) => ({ intake, plan, split, settings: { ...p.settings, units }, onboardedAt: p.onboardedAt ?? new Date().toISOString() }));
      posthog.capture("onboarding_completed", {
        goal: intake.goal,
        experience: intake.experience,
        lifting_days_per_week: intake.liftingDaysPerWeek,
        equipment: intake.equipment,
        training_style: intake.trainingStyle,
        steps_skipped: Array.from(skipped),
        calorie_target: plan.calorieTarget,
      });
      setReadyPlan(plan);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't save your plan.", "error");
    } finally {
      savingPlan.current = false;
      setBuilding(false);
    }
  }

  function continueToPlan() {
    const lines = assumptionLines(skipped, d);
    if (lines.length) sessionStorage.setItem("simplyfit:assumptions", JSON.stringify(lines));
    else sessionStorage.removeItem("simplyfit:assumptions");
    if (accountTier(data.profile.settings.access?.plan) !== "free") {
      router.replace("/plan?welcome=1");
      return;
    }
    setChoosingPlan(true);
  }

  async function chooseAccountPlan(plan: AccountTier) {
    posthog.capture("plan_selected", { plan, source: "onboarding" });
    if (plan === "free") {
      setPlanBusy("free");
      try {
        if (authMode === "supabase") {
          const token = await accessToken();
          const res = await fetch("/api/billing/choose", {
            method: "POST",
            headers: { "content-type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
            body: JSON.stringify({ plan: "free" }),
          });
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          if (!res.ok) throw new Error(body?.error ?? "Couldn't save that plan.");
        }
        await updateProfile((p) => ({ settings: { ...p.settings, access: { disabledAt: p.settings.access?.disabledAt ?? null, plan: "free" } } }));
        router.replace("/plan?welcome=1");
      } catch (e) {
        toast(e instanceof Error ? e.message : "Couldn't save that plan.", "error");
        setPlanBusy(null);
      }
      return;
    }
    setPlanBusy(plan);
    try {
      await startPaidCheckout(plan, "/plan?welcome=1");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't start checkout.", "error");
      setPlanBusy(null);
    }
  }

  const current = STEPS[step];
  const needsBody = step === 1;

  if (building) return <Building />;
  if (choosingPlan) {
    const freeOnly = usesMinorPlanLimits(Number(d.age));
    const requested = new URLSearchParams(window.location.search).get("plan");
    const requestedLabel = requested === "paid" ? "Paid" : requested === "unlimited" ? "Unlimited" : null;
    return (
      <div className="mx-auto flex min-h-[100svh] w-full max-w-5xl flex-col px-5 py-8">
        <Logo href="#" />
        <h1 className="mt-10 font-display text-[40px] leading-[1.05] tracking-tight sm:text-[48px]">{freeOnly ? "Start with Free" : "Choose how you want to use it"}</h1>
        {freeOnly ? (
          <>
            <p className="mt-3 max-w-xl text-[15px] text-muted">Free includes your personalized plan and manual logging. Paid subscriptions and hosted AI features are available from age {ADULT_AGE}.</p>
            <Button className="mt-8 self-start" loading={planBusy === "free"} onClick={() => chooseAccountPlan("free")}>Start free</Button>
          </>
        ) : (
          <>
            <p className="mt-3 max-w-xl text-[15px] text-muted">
              {requestedLabel ? `You came here for ${requestedLabel}. Choose it below or start free.` : "Free is enough to start. Paid and Unlimited increase your AI limits."} You can change or cancel later in Settings.
            </p>
            <div className="mt-8">
              <PlanCards busy={planBusy} onChoose={chooseAccountPlan} />
            </div>
          </>
        )}
      </div>
    );
  }
  if (readyPlan) {
    const revealIntake: Intake = { ...d, age: Number(d.age), heightCm: Number(d.heightCm), weightKg: Number(d.weightKg) };
    return <PlanReveal plan={readyPlan} intake={revealIntake} units={units} lines={assumptionLines(skipped, d)} goal={GOAL_LABEL[d.goal]} onContinue={continueToPlan} />;
  }

  return (
    <MotionConfig reducedMotion="never">
    <div className="flex min-h-[100svh] flex-col">
      <header className="mx-auto flex w-full max-w-2xl items-center justify-between px-5 pt-5">
        <Logo href="#" />
        <span className="flex items-center gap-4">
          {actor?.isAdmin && (
            <Link href="/admin" className="text-[13px] font-medium text-ink">
              Admin
            </Link>
          )}
          <span className="text-[13px] tabular text-muted">
            {step + 1} of {STEPS.length}
          </span>
        </span>
      </header>
      <div className="mx-auto mt-4 w-full max-w-2xl px-5">
        <div className="flex gap-1.5">
          {STEPS.map((s, i) => (
            <div key={s.key} className="h-1 flex-1 overflow-hidden rounded-full bg-sunken">
              <motion.div className="h-full bg-accent" initial={false} animate={{ width: i <= step ? "100%" : "0%" }} transition={{ type: "spring", stiffness: 200, damping: 30 }} />
            </div>
          ))}
        </div>
      </div>

      <main className="mx-auto w-full max-w-2xl flex-1 px-5 pb-36 pt-10">
        <AnimatePresence mode="wait" custom={dir}>
          <motion.section
            key={current.key}
            custom={dir}
            initial={{ opacity: 0, x: dir * 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: dir * -24 }}
            transition={{ type: "spring", stiffness: 380, damping: 36 }}
          >
            <h1 className="font-display text-[36px] leading-[1.05] tracking-tight sm:text-[44px]">{current.title}</h1>
            <p className="mt-2 text-[15px] text-muted">{current.sub}</p>
            <div className="mt-8 space-y-7">
              {step === 0 && (
                <>
                  <Choices stagger options={GOALS} value={d.goal} onChange={(v) => set("goal", v)} />
                  {d.goal === "custom" && (
                    <Field label="Describe your goal">
                      <Input value={d.customGoal} onChange={(e) => set("customGoal", e.target.value)} placeholder="e.g. Hike Kilimanjaro next summer" autoFocus />
                    </Field>
                  )}
                </>
              )}

              {step === 1 && (
                <>
                  <div className="flex flex-wrap gap-2">
                    <Segmented
                      size="sm"
                      value={units.weight}
                      onChange={(v) => setUnits((u) => ({ ...u, weight: v }))}
                      options={[
                        { value: "lb", label: "lb" },
                        { value: "kg", label: "kg" },
                      ]}
                    />
                    <Segmented
                      size="sm"
                      value={units.height}
                      onChange={(v) => setUnits((u) => ({ ...u, height: v }))}
                      options={[
                        { value: "imperial", label: "ft / in" },
                        { value: "metric", label: "cm" },
                      ]}
                    />
                  </div>
                  <Instrument>
                    <InstrumentRow>
                      <Field label="Age">
                        <UnitInput value={d.age} unit="years" min={0} max={120} step={1} onChange={(value) => set("age", value)} />
                      </Field>
                    </InstrumentRow>
                    <InstrumentRow>
                      <Field label="Height" hint={units.height === "imperial" ? "For example, 5 ft 9 in is 69 inches." : undefined}>
                        <UnitInput
                          value={d.heightCm === "" ? "" : round(d.heightCm / (units.height === "imperial" ? 2.54 : 1), 0.01)}
                          unit={units.height === "imperial" ? "in" : "cm"}
                          step={0.1}
                          onChange={(value) => set("heightCm", value === "" ? "" : value * (units.height === "imperial" ? 2.54 : 1))}
                        />
                      </Field>
                    </InstrumentRow>
                    <InstrumentRow>
                      <Field label="Current weight">
                        <UnitInput
                          value={d.weightKg === "" ? "" : round(units.weight === "lb" ? kgToLb(d.weightKg) : d.weightKg, 0.01)}
                          unit={units.weight}
                          step={0.1}
                          onChange={(value) => set("weightKg", value === "" ? "" : units.weight === "lb" ? lbToKg(value) : value)}
                        />
                      </Field>
                    </InstrumentRow>
                    <InstrumentRow>
                      <Field label="Goal weight" hint="Optional">
                        <UnitInput
                          value={d.goalWeightKg == null ? "" : round(units.weight === "lb" ? kgToLb(d.goalWeightKg) : d.goalWeightKg, 0.01)}
                          unit={units.weight}
                          min={0}
                          step={0.1}
                          onChange={(value) => set("goalWeightKg", value === "" || value <= 0 ? null : units.weight === "lb" ? lbToKg(value) : value)}
                        />
                      </Field>
                    </InstrumentRow>
                  </Instrument>
                  <Field label="Sex" hint="Optional. This slightly improves the energy estimate.">
                    <Choices
                      stagger
                      columns={3}
                      size="sm"
                      value={d.sex}
                      onChange={(v) => set("sex", v)}
                      options={[
                        { value: "male", label: "Male" },
                        { value: "female", label: "Female" },
                        { value: "unspecified", label: "Prefer not to say" },
                      ]}
                    />
                  </Field>
                </>
              )}

              {step === 2 && (
                <>
                  <Field label="Lifting experience">
                    <Choices
                      stagger
                      columns={3}
                      size="sm"
                      value={d.experience}
                      onChange={(v) => set("experience", v)}
                      options={[
                        { value: "new", label: "New", description: "Under a year" },
                        { value: "intermediate", label: "Some", description: "1–3 years" },
                        { value: "advanced", label: "Experienced", description: "3+ years" },
                      ]}
                    />
                  </Field>
                  <Instrument>
                    <InstrumentRow>
                      <DayScale value={d.liftingDaysPerWeek} onChange={(v) => set("liftingDaysPerWeek", v)} />
                    </InstrumentRow>
                    <InstrumentRow>
                      <ScaleSlider
                        label="Typical session"
                        value={d.liftingSessionMinutes}
                        display={`${d.liftingSessionMinutes} min`}
                        min={30}
                        max={90}
                        step={5}
                        onChange={(v) => set("liftingSessionMinutes", v)}
                        ticks={[
                          { value: 30, label: "30" },
                          { value: 90, label: "90" },
                        ]}
                      />
                    </InstrumentRow>
                  </Instrument>
                  <Field label="Training style you enjoy">
                    <Choices
                      stagger
                      size="sm"
                      value={d.trainingStyle}
                      onChange={(v) => set("trainingStyle", v)}
                      options={[
                        { value: "general", label: "Balanced", description: "Strength and fitness" },
                        { value: "hypertrophy", label: "Build muscle", description: "Moderate reps, more volume" },
                        { value: "strength", label: "Get stronger", description: "Heavier, lower reps" },
                        { value: "athletic", label: "Athletic", description: "Power and conditioning" },
                      ]}
                    />
                  </Field>
                  <Field label="Equipment you have">
                    <Choices
                      stagger
                      size="sm"
                      value={d.equipment}
                      onChange={(v) => set("equipment", v)}
                      options={(Object.keys(EQUIPMENT_LABEL) as Intake["equipment"][]).map((k) => ({ value: k, label: EQUIPMENT_LABEL[k] }))}
                    />
                  </Field>
                </>
              )}

              {step === 3 && (
                <>
                  <Instrument>
                    <InstrumentRow>
                      <ScaleSlider
                        label="Cardio per week"
                        value={d.cardioMinutesPerWeek}
                        display={d.cardioMinutesPerWeek === 0 ? "None" : `${d.cardioMinutesPerWeek} min`}
                        hint={d.cardioMinutesPerWeek === 0 ? undefined : `About ${Math.round(d.cardioMinutesPerWeek / 7)} min a day`}
                        min={0}
                        max={420}
                        step={10}
                        onChange={(v) => set("cardioMinutesPerWeek", v)}
                        ticks={[
                          { value: 0, label: "0" },
                          { value: 120, label: "2h" },
                          { value: 240, label: "4h" },
                          { value: 420, label: "7h" },
                        ]}
                      />
                    </InstrumentRow>
                    <InstrumentRow>
                      <ScaleSlider
                        label="Average daily steps"
                        value={d.averageSteps}
                        display={d.averageSteps.toLocaleString()}
                        min={1000}
                        max={20000}
                        step={500}
                        onChange={(v) => set("averageSteps", v)}
                        ticks={[
                          { value: 1000, label: "1k" },
                          { value: 5000, label: "5k" },
                          { value: 10000, label: "10k" },
                          { value: 15000, label: "15k" },
                          { value: 20000, label: "20k" },
                        ]}
                      />
                    </InstrumentRow>
                    <InstrumentRow>
                      <ScaleSlider
                        label="Average sleep"
                        value={d.sleepHours}
                        display={sleepLabel(d.sleepHours)}
                        min={4}
                        max={10}
                        step={0.25}
                        onChange={(v) => set("sleepHours", v)}
                        ticks={[
                          { value: 4, label: "4h" },
                          { value: 6, label: "6h" },
                          { value: 8, label: "8h" },
                          { value: 10, label: "10h" },
                        ]}
                      />
                    </InstrumentRow>
                  </Instrument>
                  {d.cardioMinutesPerWeek > 0 && (
                    <Field label="What kind of cardio is it?" hint="So walking or running isn't counted twice, once in your steps and again as cardio.">
                      <Choices
                        stagger
                        size="sm"
                        value={d.cardioKind ?? "steps"}
                        onChange={(v) => set("cardioKind", v)}
                        options={[
                          { value: "steps", label: "Walking or running", description: "Already in my step count" },
                          { value: "other", label: "Bike, swim, classes", description: "Not in my step count" },
                          { value: "mixed", label: "A bit of both", description: "Count half of it" },
                        ]}
                      />
                    </Field>
                  )}
                  <Field label="Outside of workouts, your day is mostly…">
                    <Choices
                      stagger
                      size="sm"
                      value={d.activityLevel}
                      onChange={(v) => set("activityLevel", v)}
                      options={[
                        { value: "sedentary", label: "Sitting", description: "Desk job, little moving" },
                        { value: "light", label: "Lightly active", description: "Some standing and walking" },
                        { value: "moderate", label: "On my feet", description: "Retail, teaching, nursing" },
                        { value: "active", label: "Physical work", description: "Trades, warehouse, labor" },
                      ]}
                    />
                  </Field>
                </>
              )}

              {step === 4 && (
                <>
                  <Field label="Food preferences" hint="Select any that apply.">
                    <DietPicks options={DIETS} value={d.dietaryPreferences} onToggle={(x) => set("dietaryPreferences", toggle(d.dietaryPreferences, x))} />
                  </Field>
                  <Field label="Allergies or foods you avoid" hint="Optional">
                    <Textarea value={d.allergies} onChange={(e) => set("allergies", e.target.value)} placeholder="e.g. peanuts, shellfish" rows={2} />
                  </Field>
                  <Field label="Meal rhythm">
                    <MealRhythm value={d.mealStructure} onChange={(v) => set("mealStructure", v)} />
                  </Field>
                </>
              )}

              {step === 5 && <PaceStep d={d} units={units} set={set} toggle={toggle} />}
            </div>
          </motion.section>
        </AnimatePresence>
      </main>

      <footer className="fixed inset-x-0 bottom-0 border-t border-line bg-canvas/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-md">
        <div className="mx-auto max-w-2xl px-5 py-3.5">
          <AnimatePresence>
            {error && (
              <motion.p initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} role="alert" className="mb-3 text-[13px] text-clay">
                {error}
              </motion.p>
            )}
          </AnimatePresence>
          <div className="flex items-center justify-between gap-3">
            <Button variant="ghost" onClick={() => go(-1)} disabled={step === 0} aria-label="Back">
              <ArrowLeft className="size-4" /> Back
            </Button>
            <div className="flex gap-2">
              {!needsBody && step > 1 && (
                <Button variant="ghost" onClick={() => go(1, true)}>
                  Skip
                </Button>
              )}
              <Button onClick={() => go(1)} size="lg">
                {step === STEPS.length - 1 ? (
                  <>
                    <Sparkles className="size-4" /> Build my plan
                  </>
                ) : (
                  <>
                    Continue <ArrowRight className="size-4" />
                  </>
                )}
              </Button>
            </div>
          </div>
        </div>
      </footer>
    </div>
    </MotionConfig>
  );
}

function PaceStep({
  d,
  units,
  set,
  toggle,
}: {
  d: Draft;
  units: Settings["units"];
  set: <K extends keyof Draft>(k: K, v: Draft[K]) => void;
  toggle: <T extends string>(list: T[], v: T) => T[];
}) {
  const directional = d.goal === "fat_loss" || d.goal === "muscle_gain";
  const minor = usesMinorPlanLimits(Number(d.age));
  const intake: Intake = { ...d, age: Number(d.age), heightCm: Number(d.heightCm), weightKg: Number(d.weightKg) };
  const paces = directional ? paceOptions(intake) : [];
  const bounds = rateBounds(intake);
  const maxKg = d.goal === "fat_loss" ? Math.abs(bounds.maxLoss) : bounds.maxGain;
  const lb = units.weight === "lb";
  const step = lb ? 0.1 : 0.05;
  const steadyKg = clamp(d.goal === "fat_loss" ? intake.weightKg * 0.005 : intake.weightKg * 0.0025, 0, maxKg);
  const [paceTouched, setPaceTouched] = useState(Boolean(d.weeklyRateChosen));
  const magnitudeKg = clamp(paceTouched ? d.weeklyRateKg : steadyKg, 0, maxKg);
  const sliderValue = lb ? Number(kgToLb(magnitudeKg).toFixed(1)) : Number(magnitudeKg.toFixed(2));
  const maxDisplay = lb ? Number(kgToLb(maxKg).toFixed(1)) : Number(maxKg.toFixed(2));
  const paceLabel = (kg: number) => (kg < 0.02 ? "Maintain" : `${(lb ? kgToLb(kg) : kg).toFixed(lb ? 1 : 2)} ${units.weight}/wk`);
  const capLabel = d.goal === "fat_loss" ? recommendedLossLabel(units, intake.age) : recommendedGainLabel(intake, units);
  const fastGain = d.goal === "muscle_gain" && exceedsRecommendedGain(magnitudeKg, intake, units);
  const hasPaceChoices = paces.length > 0;
  const DESCRIPTION: Record<string, string> = {
    Gentle: "Easiest to sustain, most food",
    Lean: "Minimal fat gain, slower",
    Steady: "Recommended for most people",
  };
  const options = paces.map((o) => ({
    value: o.kgPerWeek,
    label: o.label,
    description:
      o.label !== "Faster"
        ? DESCRIPTION[o.label]
        : d.goal === "fat_loss"
          ? o.capped
            ? minor
              ? "Fastest loss available before 18"
              : "The fastest this plan will set"
            : "Harder; best for shorter phases"
          : "More food, some extra fat gain",
  }));
  const fmt = (kg: number) => `${(lb ? kgToLb(kg) : kg).toFixed(lb ? 1 : 2)} ${units.weight}/week`;
  const steadyCard = options.find((o) => o.label === "Steady") ?? options[Math.floor(options.length / 2)] ?? options[0];
  const matchedCard = options.find((o) => Math.abs(o.value - magnitudeKg) < 0.03);
  const selectedCardId = !paceTouched && steadyCard ? steadyCard.label : matchedCard?.label ?? "";

  function pickPace(kg: number) {
    setPaceTouched(true);
    set("weeklyRateKg", round(clamp(kg, 0, maxKg), 0.01));
    set("weeklyRateChosen", true);
  }

  const PRIORITIES: { value: Priority; label: string; description: string; icon: React.ReactNode }[] = [
    { value: "more_food", label: "More food", description: "I'd rather walk more than eat less", icon: <Utensils className="size-4" /> },
    { value: "less_cardio", label: "Less cardio", description: "Keep cardio light", icon: <Timer className="size-4" /> },
    { value: "fewer_days", label: "Fewer training days", description: "My schedule is tight", icon: <CalendarDays className="size-4" /> },
    { value: "faster", label: "Faster results", description: "I'm okay with a tougher plan", icon: <Zap className="size-4" /> },
  ];

  return (
    <>
      {directional && hasPaceChoices && (
        <Field label={d.goal === "fat_loss" ? "How quickly would you like to lose weight?" : "How quickly would you like to gain?"}>
          <PaceCards
            value={selectedCardId}
            onChange={(label) => {
              const o = options.find((x) => x.label === label);
              if (o) pickPace(o.value);
            }}
            options={options.map((o) => ({ id: o.label, label: o.label, figure: fmt(o.value), description: o.description }))}
          />
          <div className="mt-6">
            <Instrument>
              <InstrumentRow>
                <ScaleSlider
                  label="Fine-tune"
                  hint={d.goal === "muscle_gain" ? `Recommended: up to ${capLabel}/week · app limit ${maxDisplay} ${units.weight}/week` : `Maintenance is 0 · up to ${capLabel}/week`}
                  value={sliderValue}
                  display={paceLabel(magnitudeKg)}
                  min={0}
                  max={maxDisplay}
                  step={step}
                  onChange={(v) => pickPace(lb ? lbToKg(v) : v)}
                  ticks={[
                    { value: 0, label: "0" },
                    { value: maxDisplay, label: String(maxDisplay) },
                  ]}
                />
              </InstrumentRow>
            </Instrument>
            {fastGain && (
              <p role="alert" className="mt-3 rounded-r-2xl border-l-4 border-accent bg-accent-soft px-3.5 py-2.5 text-[13px] leading-relaxed text-accent-strong">
                {aggressiveGainMessage(intake, units)}
              </p>
            )}
          </div>
        </Field>
      )}
      {directional && !hasPaceChoices && (
        <p className="rounded-2xl bg-sunken/70 px-4 py-3 text-[13px] leading-relaxed text-muted">
          {d.goal === "fat_loss"
            ? usesMinorPlanLimits(Number(d.age))
              ? "Your plan will aim to maintain your weight. Simply Fit starts recommending weight-loss targets at age 18."
              : "Your estimated maintenance is already at the lowest calories this plan will set, so there is no loss pace to choose. The plan will hold your weight steady."
            : "There is no gain pace to choose with these numbers. The plan will hold at maintenance."}
        </p>
      )}
      <Field label="What matters most to you?" hint="Optional. Choose any that apply.">
        <Choices stagger multiple value={d.priorities} onChange={(v) => set("priorities", toggle(d.priorities, v))} options={PRIORITIES} />
      </Field>
      <p className="rounded-2xl bg-sunken/70 px-4 py-3 text-[13px] leading-relaxed text-muted">
        Simply Fit gives general fitness and nutrition guidance, not medical advice. If you're pregnant, managing a medical condition, or have a history of disordered
        eating, please check with a qualified professional before changing how you eat.
      </p>
    </>
  );
}

function sleepLabel(hours: number) {
  const h = Math.floor(hours);
  const m = Math.round((hours % 1) * 60);
  return m ? `${h}h ${m}m` : `${h}h`;
}

const EXPERIENCE_LABEL = { new: "new to lifting", intermediate: "some lifting experience", advanced: "experienced" } as const;
const ACTIVITY_LABEL = { sedentary: "mostly sitting", light: "lightly active", moderate: "on your feet", active: "physical work", very_active: "very active" } as const;
const MEAL_LABEL = { three_meals: "three meals", three_plus_snacks: "meals plus snacks", two_meals: "two bigger meals", flexible: "a flexible meal rhythm" } as const;

function assumptionLines(skipped: Set<string>, d: Draft) {
  const lines: string[] = [];
  if (skipped.has("training")) {
    lines.push(`Training: ${EXPERIENCE_LABEL[d.experience]}, ${d.liftingDaysPerWeek} lifting days a week, ${d.liftingSessionMinutes}-minute sessions, ${EQUIPMENT_LABEL[d.equipment].toLowerCase()}.`);
  }
  if (skipped.has("activity")) {
    lines.push(`Activity: about ${d.averageSteps.toLocaleString()} steps a day, ${d.cardioMinutesPerWeek} minutes of cardio a week, ${d.sleepHours} hours of sleep, and days that are ${ACTIVITY_LABEL[d.activityLevel]}.`);
  }
  if (skipped.has("food")) {
    const diets = d.dietaryPreferences.length ? d.dietaryPreferences.join(", ") : "no diet selected";
    const avoid = d.allergies.trim() ? `avoiding ${d.allergies.trim()}` : "nothing listed to avoid";
    lines.push(`Food: ${diets}, ${MEAL_LABEL[d.mealStructure]}, ${avoid}.`);
  }
  if (skipped.has("pace")) {
    lines.push(d.priorities.length ? "Pace: the steady default, plus priorities you had already picked." : "Pace: a steady rate, with no extra priorities.");
  }
  return lines;
}

function PlanReveal({ plan, intake, units, lines, goal, onContinue }: { plan: Plan; intake: Intake; units: Settings["units"]; lines: string[]; goal: string; onContinue: () => void }) {
  const stats = [
    ["Calories", plan.calorieTarget.toLocaleString()],
    ["Protein", `${plan.proteinG} g`],
    ["Lifting", `${plan.levers.liftingDays} days / week`],
    ["Steps", plan.levers.stepTarget.toLocaleString()],
    ["Cardio", `${plan.levers.cardioMinutesPerWeek} min / week`],
    ["Sleep", `${plan.sleepTargetHours} h`],
  ];
  return (
    <div className="mx-auto flex min-h-[100svh] w-full max-w-2xl flex-col px-5 py-8">
      <Logo href="#" />
      <p className="mt-10 text-[13px] font-medium uppercase tracking-[0.14em] text-accent">{goal}</p>
      <h1 className="mt-2 font-display text-[40px] leading-[1.05] tracking-tight sm:text-[48px]">Here's your plan</h1>
      <p className="mt-2 text-[15px] text-muted">These are the numbers we'll use. You can change any of them on the next screen.</p>
      <dl className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {stats.map(([label, value]) => (
          <div key={label} className="rounded-2xl border border-line bg-surface px-4 py-3">
            <dt className="text-[12px] text-muted">{label}</dt>
            <dd className="mt-1 text-[18px] font-semibold tabular tracking-tight">{value}</dd>
          </div>
        ))}
      </dl>
      <NutritionNotices intake={intake} plan={plan} units={units} className="mt-6" />
      <div className="mt-6 rounded-2xl bg-sunken/70 px-4 py-3 text-[13px] leading-relaxed text-muted">
        {lines.length ? (
          <>
            <p className="font-medium text-ink-soft">You skipped a few steps, so these are assumptions:</p>
            <ul className="mt-2 list-disc space-y-1 pl-4">
              {lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </>
        ) : (
          <p>You answered each step, so nothing here was filled in behind your back.</p>
        )}
      </div>
      <p className="mt-4 text-[13px] leading-relaxed text-muted">General fitness guidance, not medical advice. Change anything that doesn't fit.</p>
      <div className="mt-8">
        <Button size="lg" onClick={onContinue}>
          Choose a plan <ArrowRight className="size-4" />
        </Button>
      </div>
    </div>
  );
}

function Building() {
  const lines = ["Estimating your energy needs", "Balancing food, steps, and cardio", "Setting up your training week", "Writing your plan"];
  return (
    <div className="grid min-h-[100svh] place-items-center px-6">
      <div className="w-full max-w-sm">
        <div className="sf-spin mb-8 size-12 rounded-full border-2 border-accent-soft border-t-accent" />
        <h1 className="font-display text-[36px] leading-tight">Building your plan</h1>
        <ul className="mt-6 space-y-3">
          {lines.map((l, i) => (
            <motion.li key={l} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.3 }} className="flex items-center gap-3 text-[15px] text-ink-soft">
              <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ delay: i * 0.3 + 0.2 }} className="grid size-5 place-items-center rounded-full bg-accent-soft">
                <Dumbbell className="size-2.5 text-accent" />
              </motion.span>
              {l}
            </motion.li>
          ))}
        </ul>
      </div>
    </div>
  );
}
