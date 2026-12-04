import { AlertTriangle, Info } from "lucide-react";
import { limitNote } from "@/lib/plan";
import { assessNutrition, sortedFlags, type NutritionFlag } from "@/lib/nutrition-policy";
import type { Intake, Plan, Settings } from "@/lib/types";
import { cn } from "@/lib/utils";

/**
 * What the math gave, and what the person should know about this plan.
 * Every screen that shows a calorie plan renders this, so the same plan can never read differently in two places.
 */
export function NutritionNotices({ intake, plan, units, extra = [], className }: { intake: Intake; plan: Plan; units: Settings["units"]; extra?: NutritionFlag[]; className?: string }) {
  const note = plan.calculation ? limitNote(plan.calculation, plan.calorieTarget, plan.levers.weeklyRateKg, intake, units) : null;
  const flags = sortedFlags([...assessNutrition(intake, plan, units), ...extra]);
  if (!note && flags.length === 0) return null;
  return (
    <div className={cn("space-y-2", className)} aria-live="polite">
      {note && (
        <p className="flex gap-2.5 rounded-2xl bg-sunken/70 px-4 py-3 text-[13px] leading-relaxed text-ink-soft">
          <Info className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
          <span>{note}</span>
        </p>
      )}
      {flags.map((f) => (
        <FlagRow key={f.id} flag={f} />
      ))}
    </div>
  );
}

export function FlagRow({ flag }: { flag: NutritionFlag }) {
  const Icon = flag.level === "note" ? Info : AlertTriangle;
  return (
    <p
      role={flag.level === "strong" ? "alert" : undefined}
      className={cn(
        "flex gap-2.5 rounded-2xl px-4 py-3 text-[13px] leading-relaxed",
        flag.level === "strong" ? "border border-clay bg-clay-soft text-ink" : flag.level === "warning" ? "bg-clay-soft text-ink-soft" : "bg-sunken/70 text-muted",
      )}
    >
      <Icon className={cn("mt-0.5 size-4 shrink-0", flag.level === "note" ? "text-muted" : "text-clay")} aria-hidden />
      <span>{flag.message}</span>
    </p>
  );
}
