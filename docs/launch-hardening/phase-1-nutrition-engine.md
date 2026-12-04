# Phase 1: nutrition engine and calorie policy

Completed Dec 3, 2026. Everything here is verified locally. Nothing is committed and nothing was applied to production.

## What changed

| Area | Before | After |
| --- | --- | --- |
| Adult calorie floor | Silent 1,000 kcal floor | 800 kcal supervision line. Between 800 and the warning line (1,200 female, 1,500 male or unspecified) is allowed as a manual choice, with a persistent warning |
| Recommended plan | Same floor as a chosen plan | Holds at the warning line and shows what the math gave |
| Silent limits | Floors, ceilings, and caps changed the pace without saying so | Every limit is recorded in `plan.calculation` and explained in plain language |
| 7,000 kcal ceiling | Could override a 16–17-year-old's limits | A sanity bound only. The minor floor wins |
| Pace options | Built separately in onboarding; out of order for heavy profiles; Steady above the 1 lb cap for teens | One function, `paceOptions`, used by onboarding and the engine. Strictly increasing, merged at the cap, and the pace you pick is the pace the plan uses |
| Cardio | Added on top of steps that already count walking and running | Asked once. Walking or running adds nothing beyond steps, other cardio adds in full, a mix counts half. Older accounts count half |
| Macros | NaN and negative input could reach a plan | Non-finite becomes 0, range is 0–1,000 g, low protein and fat carry warnings |
| Goal timeline | Stored text in the plan could go stale | Computed live by `projectGoal` from the latest logged weight |
| Saved plan re-read | The stored pace is rounded, so re-reading drifted the total by about 10 kcal | `rebuildPlan` keeps the saved calories. Used by My plan and by a unit change |

## Warnings now shown

`src/lib/nutrition-policy.ts` is the single source. Every screen renders it through `NutritionNotices`.

- Supervision line (strong), below the warning line, deficit larger than min(1,000 kcal, 25% of maintenance), below estimated BMR (note).
- BMI under 18.5 while choosing fat loss (strong under 17), with wording that BMI ignores muscle.
- Ages 16–17 choosing fat loss under the 85th BMI-for-age percentile (CDC LMS data, embedded).
- Goal weight under a healthy BMI (adults) or the 5th percentile (ages 16–17), shown in Settings.
- Protein under 0.8 g/kg, fat under 20% of calories or 0.5 g/kg, carbs under 130 g (note only, so low-carb is not called unsafe).

## Database (migration `0009_nutrition_integrity.sql`, NOT applied to production)

`NOT VALID` check constraints: they apply to every new insert and update and do not scan existing rows.

- `food_entries`: calories 0–100,000; protein, carbs, fat 0–10,000 (also rejects NaN and Infinity).
- `cardio_entries.minutes` at most 1,440.
- `daily_logs`: weight 20–700 kg, steps 0–200,000, sleep 0–24 h.
- `profiles.plan`: calorie, protein, carbs, fat, and maintenance numbers must be real and in range.

A read-only count of production found 9 food rows, 8 cardio rows, 3 daily logs, and 7 profiles. **None violate the constraints**, so validating them later is safe.

## Evidence

- `tests/audit/nutrition-audit.test.ts`: 37 checks over a 40,320-profile grid. Every former `it.fails` is now a normal assertion.
- `tests/db/permissions.test.ts`: the six data-integrity gaps flipped from expected failure to passing. 22 pass, 2 expected failures remain (`consume_ai_quota` in Phase 5, the health-sync settings race in Phase 5).
- Typecheck clean, lint 0 errors (the same 2 older warnings), build passes.
- Browser check against local Supabase: onboarding (cardio question, pace cards), plan reveal, My plan at 1,200 and at a manual 900 kcal.

## Open items for you

1. **Resolved Dec 4 (owner decision).** The ages 16–17 guideline floor (1,800 female, 2,400 male or unspecified) used to force a surplus for very small teens who chose fat loss. The floor is now capped at maintenance, so such a plan holds weight. The 1 lb/week loss cap, and the floor for teens whose maintenance is above the guideline, are unchanged. Covered by tests over the whole 16–17 grid.
2. **Legal text to update in Phase 2.** `/medical` still says the plan "will not set calories below the sedentary estimate" for ages 16–17. That is no longer exactly true for very small teens. It is not edited now because any legal edit bumps the version and re-prompts every user. Fold it into the single Phase 2 legal bump.
3. **Migration 0009** needs your approval before it goes to production.
4. The Phase 5 items found here are unchanged: `consume_ai_quota`, the health-sync settings race.
