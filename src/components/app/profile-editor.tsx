"use client";

import { useState } from "react";
import { PencilLine, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, inputClass, Input, Segmented, UnitInput } from "@/components/ui/field";
import { Sheet } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import { FlagRow } from "@/components/app/nutrition-notices";
import { onboardingBodyError } from "@/lib/onboarding-body";
import { goalWeightFlags } from "@/lib/nutrition-policy";
import { recalculatePlanForIntake } from "@/lib/plan";
import { ProfileConflictError } from "@/lib/profile-save";
import { useStore } from "@/lib/store";
import type { ActivityLevel, EquipmentAccess, Experience, Goal, Intake, Sex, TrainingStyle } from "@/lib/types";
import { cmToFtIn, displayWeight, formatHeight, formatWeight, ftInToCm, inputWeightToKg } from "@/lib/units";
import { round } from "@/lib/utils";

const GOALS: { value: Goal; label: string }[] = [
  { value: "fat_loss", label: "Lose fat" },
  { value: "muscle_gain", label: "Build muscle" },
  { value: "recomp", label: "Recomposition" },
  { value: "maintenance", label: "Maintain" },
  { value: "endurance", label: "Endurance" },
  { value: "general_health", label: "General health" },
  { value: "custom", label: "Something else" },
];

const EXPERIENCE: { value: Experience; label: string }[] = [
  { value: "new", label: "New to lifting" },
  { value: "intermediate", label: "1–3 years" },
  { value: "advanced", label: "3+ years" },
];

const EQUIPMENT: { value: EquipmentAccess; label: string }[] = [
  { value: "full_gym", label: "Full gym" },
  { value: "home_gym", label: "Home gym" },
  { value: "home_dumbbells", label: "Dumbbells at home" },
  { value: "bodyweight", label: "Bodyweight only" },
];

const TRAINING_STYLE: { value: TrainingStyle; label: string }[] = [
  { value: "general", label: "Balanced" },
  { value: "hypertrophy", label: "Build muscle" },
  { value: "strength", label: "Strength" },
  { value: "athletic", label: "Athletic" },
];

const ACTIVITY: { value: ActivityLevel; label: string }[] = [
  { value: "sedentary", label: "Mostly sitting" },
  { value: "light", label: "Lightly active" },
  { value: "moderate", label: "On my feet" },
  { value: "active", label: "Physical work" },
  { value: "very_active", label: "Very active" },
];

function Select<T extends string>({ value, onChange, options }: { value: T; onChange: (value: T) => void; options: { value: T; label: string }[] }) {
  return (
    <select className={inputClass} value={value} onChange={(event) => onChange(event.target.value as T)}>
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  );
}

function Group({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-line bg-canvas/50 p-4 sm:p-5">
      <h3 className="text-[14px] font-semibold text-ink">{title}</h3>
      <p className="mt-0.5 text-[12px] leading-relaxed text-muted">{description}</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">{children}</div>
    </div>
  );
}

export function ProfileEditor() {
  const toast = useToast();
  const { data, updateProfile } = useStore();
  const { profile } = data;
  const intake = profile.intake;
  const units = profile.settings.units;
  const [draft, setDraft] = useState<Intake | null>(null);
  const [name, setName] = useState(profile.displayName);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!intake) return null;

  function openEditor() {
    setDraft(intake);
    setName(profile.displayName);
    setError(null);
  }

  function closeEditor() {
    if (!saving) setDraft(null);
  }

  const dirty = draft !== null && (name.trim() !== profile.displayName || JSON.stringify(draft) !== JSON.stringify(intake));

  const set = <K extends keyof Intake>(key: K, value: Intake[K]) => {
    setError(null);
    setDraft((current) => current ? { ...current, [key]: value } : current);
  };

  async function save() {
    if (saving || !dirty || !draft || !intake) return;
    const bodyError = onboardingBodyError({ ...draft, bodyConfirmed: true });
    if (bodyError) {
      setError(bodyError);
      return;
    }
    if (draft.goal === "custom" && !draft.customGoal.trim()) {
      setError("Describe your goal, or choose another goal.");
      return;
    }
    if (!name.trim()) {
      setError("Enter your name.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const nextIntake: Intake = { ...draft, customGoal: draft.customGoal.trim(), bodyConfirmed: true };
      const nextPlan = profile.plan ? recalculatePlanForIntake(intake, nextIntake, profile.plan, units) : profile.plan;
      await updateProfile({ displayName: name.trim(), intake: nextIntake, plan: nextPlan });
      setDraft(null);
      toast("Profile updated · plan estimates refreshed");
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Couldn't update your profile.";
      if (cause instanceof ProfileConflictError) setDraft(null);
      else setError(message);
      toast(message, "error");
    } finally {
      setSaving(false);
    }
  }

  const height = cmToFtIn(draft?.heightCm ?? intake.heightCm);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-accent-soft text-accent-strong" aria-hidden="true">
            <UserRound className="size-5" />
          </span>
          <div className="min-w-0">
            <p className="break-words text-sm font-semibold text-ink">{profile.displayName || "Personal details"}</p>
            <p className="mt-0.5 text-[13px] text-muted">
              {intake.age} years old · {formatHeight(intake.heightCm, units)} · {formatWeight(intake.weightKg, units)}
            </p>
          </div>
        </div>
        <Button type="button" variant="secondary" aria-haspopup="dialog" onClick={openEditor}>
          <PencilLine className="size-4" /> Update profile
        </Button>
      </div>
      <Sheet open={draft !== null} onClose={closeEditor} title="Update profile" className="flex flex-col overflow-hidden sm:max-w-4xl">
        {draft && (
          <form className="flex min-h-0 flex-col" onSubmit={(event) => { event.preventDefault(); void save(); }}>
            <div className="min-h-0 overflow-y-auto overscroll-contain p-1">
              <fieldset disabled={saving} className="min-w-0 space-y-4">
                <Group title="Body details" description="These update energy, calorie, and macro estimates. Your logged history is not changed.">
                  <Field label="Name" className="sm:col-span-2">
                    <Input value={name} onChange={(event) => { setError(null); setName(event.target.value); }} maxLength={100} />
                  </Field>
                  <Field label="Age">
                    <UnitInput value={draft.age} onChange={(value) => value !== "" && set("age", value)} unit="years" min={16} max={90} step={1} />
                  </Field>
                  <Field label="Sex" hint="Optional; it slightly improves the estimate.">
                    <Segmented<Sex>
                      className="w-full justify-stretch"
                      value={draft.sex}
                      onChange={(value) => set("sex", value)}
                      options={[{ value: "female", label: "Female" }, { value: "male", label: "Male" }, { value: "unspecified", label: "Skip" }]}
                    />
                  </Field>
                  {units.height === "imperial" ? (
                    <Field label="Height">
                      <div className="grid grid-cols-2 gap-2">
                        <UnitInput value={height.ft} onChange={(value) => value !== "" && set("heightCm", ftInToCm(value, height.inches))} unit="ft" min={3} max={7} step={1} />
                        <UnitInput value={height.inches} onChange={(value) => value !== "" && set("heightCm", ftInToCm(height.ft, value))} unit="in" min={0} max={11.9} step={0.1} />
                      </div>
                    </Field>
                  ) : (
                    <Field label="Height">
                      <UnitInput value={round(draft.heightCm, 0.1)} onChange={(value) => value !== "" && set("heightCm", value)} unit="cm" min={120} max={230} step={0.1} />
                    </Field>
                  )}
                  <Field label="Current weight">
                    <UnitInput
                      value={displayWeight(draft.weightKg, units, 1)}
                      onChange={(value) => value !== "" && set("weightKg", inputWeightToKg(value, units))}
                      unit={units.weight}
                      min={units.weight === "lb" ? 77.2 : 35}
                      max={units.weight === "lb" ? 661.4 : 300}
                      step={0.1}
                    />
                  </Field>
                </Group>

                <Group title="Goal" description="Changing this refreshes the estimate while keeping your saved plan controls and training schedule.">
                  <Field label="Primary goal">
                    <Select value={draft.goal} onChange={(value) => set("goal", value)} options={GOALS} />
                  </Field>
                  <Field label="Goal weight" hint="Optional">
                    <UnitInput
                      value={draft.goalWeightKg == null ? "" : displayWeight(draft.goalWeightKg, units, 1)}
                      onChange={(value) => set("goalWeightKg", value === "" || value <= 0 ? null : inputWeightToKg(value, units))}
                      unit={units.weight}
                      min={0}
                      step={0.1}
                    />
                  </Field>
                  {draft.goal === "custom" && (
                    <Field label="Describe your goal" className="sm:col-span-2">
                      <Input value={draft.customGoal} onChange={(event) => set("customGoal", event.target.value)} maxLength={160} />
                    </Field>
                  )}
                  {goalWeightFlags(draft).map((flag) => (
                    <div key={flag.id} className="sm:col-span-2"><FlagRow flag={flag} /></div>
                  ))}
                </Group>

                <Group title="Training" description="Tell Simply Fit what your normal training currently looks like.">
                  <Field label="Lifting experience">
                    <Select value={draft.experience} onChange={(value) => set("experience", value)} options={EXPERIENCE} />
                  </Field>
                  <Field label="Training style">
                    <Select value={draft.trainingStyle} onChange={(value) => set("trainingStyle", value)} options={TRAINING_STYLE} />
                  </Field>
                  <Field label="Lifting days per week">
                    <UnitInput value={draft.liftingDaysPerWeek} onChange={(value) => value !== "" && set("liftingDaysPerWeek", value)} unit="days" min={0} max={7} step={1} />
                  </Field>
                  <Field label="Typical session">
                    <UnitInput value={draft.liftingSessionMinutes} onChange={(value) => value !== "" && set("liftingSessionMinutes", value)} unit="min" min={15} max={180} step={5} />
                  </Field>
                  <Field label="Equipment" className="sm:col-span-2">
                    <Select value={draft.equipment} onChange={(value) => set("equipment", value)} options={EQUIPMENT} />
                  </Field>
                </Group>

                <Group title="Activity and recovery" description="Use typical weekly averages. These help keep the maintenance estimate realistic.">
                  <Field label="Average daily steps">
                    <UnitInput value={draft.averageSteps} onChange={(value) => value !== "" && set("averageSteps", value)} unit="steps" min={0} max={50000} step={500} />
                  </Field>
                  <Field label="Day-to-day activity">
                    <Select value={draft.activityLevel} onChange={(value) => set("activityLevel", value)} options={ACTIVITY} />
                  </Field>
                  <Field label="Cardio per week">
                    <UnitInput value={draft.cardioMinutesPerWeek} onChange={(value) => value !== "" && set("cardioMinutesPerWeek", value)} unit="min" min={0} max={600} step={10} />
                  </Field>
                  <Field label="Average sleep">
                    <UnitInput value={draft.sleepHours} onChange={(value) => value !== "" && set("sleepHours", value)} unit="hours" min={3} max={12} step={0.25} />
                  </Field>
                  {draft.cardioMinutesPerWeek > 0 && (
                    <Field label="Cardio type" className="sm:col-span-2" hint="Walking and running may already be represented by your step count.">
                      <Select
                        value={draft.cardioKind ?? "mixed"}
                        onChange={(value) => set("cardioKind", value)}
                        options={[
                          { value: "steps", label: "Mostly walking or running" },
                          { value: "other", label: "Mostly bike, swim, or classes" },
                          { value: "mixed", label: "A mix of both" },
                        ]}
                      />
                    </Field>
                  )}
                </Group>
              </fieldset>
            </div>
            <div className="mt-3 shrink-0 space-y-3 border-t border-line pt-3">
              {error && <p role="alert" className="rounded-xl bg-clay-soft px-3.5 py-2.5 text-[13px] text-clay">{error}</p>}
              <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" disabled={saving} onClick={closeEditor}>Cancel</Button>
                <Button type="submit" disabled={!dirty} loading={saving}>Save profile</Button>
              </div>
            </div>
          </form>
        )}
      </Sheet>
    </>
  );
}
