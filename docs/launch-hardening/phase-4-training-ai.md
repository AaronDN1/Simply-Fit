# Phase 4: Training AI validation (section 3.8)

Status: code complete and verified with mocked tests. Real-AI checks are not run yet; they need your approval for OpenAI spend. No database migration is needed for this phase.

## What the spec asked for

Ensure AI training drafts reflect the user's experience, equipment, goals, session length, and age. Investigate unrealistic volume, excessive frequency, inappropriate intensity, insufficient recovery, unavailable equipment, sessions over the requested duration, contradictory schedules, and invalid prescriptions. Use deterministic validation for objectively invalid output. Do not unnecessarily restrict experienced users.

## What changed

| Area | Change | Where |
|---|---|---|
| Browser can change profile facts | For signed-in users, the coach route reads experience, equipment, age, session length, and training days from the stored profile. The browser copy is used only in local demo mode or when a stored value is missing. | `src/app/api/ai/coach/route.ts`, `src/lib/supabase/server.ts` |
| Stored values validated | `loadOwnAiProfile` returns only values that match the allowed enums or ranges, otherwise null. | `src/lib/supabase/server.ts` |
| Unchecked drafts | Every draft (AI and offline planner) runs through `checkSplit`. Problems come back as a `warnings` list. Nothing is rejected for these reasons. | `src/lib/training-policy.ts`, route |
| Invalid prescriptions | RPE snaps to the nearest half point within 5 to 10; reps are put in order. Rotations keep their copy of the days in step. | `tidyPrescription` |
| Built-in planner fits the session | Each training day is trimmed to the requested session length. Accessories are dropped first, then compounds, and a day keeps at least two exercises. Applies to recommended splits, templates, and the offline planner. | `src/lib/workouts.ts` (`fitToSession`) |
| Templates | Built-in templates have source `template` and show a "Template" badge. Editing one turns it into a custom split, as with recommended splits. | `workouts.ts`, `types.ts`, `split-editor.tsx`, `workout-logger.tsx` |
| Warnings in the UI | The AI sheet shows a "Check these before you use the plan" box above "Use this split". The box says these are notes, not blocks. | `split-editor.tsx` |
| Model context | The prompt includes the stored age. | route |

## The checks

- **Session length:** each set is assumed to take 40 seconds of work plus its rest. A day is flagged when it runs more than 10% over the requested session length.
- **Equipment:** each library exercise must need only equipment in the user's setup. A custom exercise not in the library is flagged as unchecked, not passed.
- **Weekly volume:** hard sets per muscle, counted on each exercise's main muscle. Above 20 sets a week is flagged for everyone. Above 12 is flagged for a new lifter.
- **Intensity:** RPE above 9 is flagged for a new lifter.
- **Schedule:** a weekly calendar must have 7 entries. A rotation may be any length.
- **Recovery:** a plan with no rest day at all is flagged.

## Planner change: effect on existing plans

You chose to make the built-in planner fit the session length. Before the change, at 45 minutes its strength-style days ran 57 to 72 minutes. After it, every built-in day fits, or keeps only two exercises.

- Recommended splits (including ones regenerated when the plan changes) now have fewer accessories on short-session plans. A plan whose split was already saved is not changed.
- Users who customized their split are not affected.

## Testing

- `tests/training-policy.test.ts` (22 tests): each check; an invariant that built-in templates and recommended splits never fail the equipment check; the planner fits 45 minutes across every equipment set, day count (1 to 6), and style; accessories are dropped before compounds; a generous session leaves the planner unchanged.
- `tests/coach-route.test.ts` (12 tests, mocked model and auth): stored equipment and age reach the model; the offline planner ignores a browser-sent equipment; an unreadable stored profile gives a 503; a signed-out request gives a 401; a draft with unavailable equipment is kept and warned; an over-long day is warned; no rest day is warned; RPE and reps are tidied; a rotation stays consistent; a malformed model reply still gives a 502.
- Full suite: 175 passed, 32 skipped (database tests need the local stack). Typecheck clean. Lint has 0 errors. Production build compiles.
- Browser: not exercised. The AI sheet needs a signed-in account with onboarding complete. The UI change is covered by typecheck only.

## Limitations

- Custom exercises that are not in the library do not count toward weekly volume. They are flagged as unchecked instead.
- The 40-second working time per set is an assumption, not measured.
- Age is passed to the model and loaded from the server, but there is no age-based training rule yet. An under-18 rule on intensity or volume would be a medical-safety policy, so it needs your decision first.
- The new-lifter thresholds (12 sets a week, RPE 9) are my starting values. Please confirm them.
- The "Recommended" and template buttons do not show the warnings box; only AI drafts do.

## Real-AI checks (not run)

The spec asks for a few real-AI checks. Each one is a paid OpenAI call, so none have run. Tell me how many you want and I will run them against the local dev server.
