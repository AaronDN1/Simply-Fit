# Phase 0: verified findings

Production was not touched. All evidence comes from four sources:
- The code.
- Git history.
- The local Supabase stack, running every migration from `0001` to `0008`.
- Two test suites:
  - `tests/audit/nutrition-audit.test.ts` runs a synthetic grid of 40,320 profiles.
  - `tests/db/permissions.test.ts` runs as real signed-in users against the local database.

Run them with `npm test` (nutrition) and `npm run test:db` (database). `npm run test:db` needs Docker and `npx supabase start`, and it refuses to run against any non-local URL.

Tests marked `it.fails` reproduce a confirmed defect. Each one passes while the defect exists and fails once it's fixed, which tells whoever fixes it to change `it.fails` to `it`.

## Baseline

| Check | Result |
| --- | --- |
| `npm ci` | OK. 0 vulnerabilities from `npm audit`. |
| `npm run lint` | 0 errors, 2 warnings (`react-hooks/exhaustive-deps` in `onboarding/page.tsx:150` and `split-editor.tsx:27`). |
| `npm run typecheck` | OK |
| `npm test` | All existing tests pass, plus 8 passing invariants and 10 expected failures in the nutrition audit. |
| `npm run build` | OK |
| `npm run test:db` | 16 checks hold; 8 confirmed gaps are expected failures. |

## Confirmed defects

Severity reflects launch risk: **High** means fix before launch, **Medium** means fix in its phase, **Low** means fix when convenient.

### Nutrition and plan engine (Phase 1)

| # | Finding | Evidence | Severity |
| --- | --- | --- | --- |
| N1 | Onboarding pace options fall out of order for heavy users. Above about 333 lb, "Steady" (0.6% of body weight) is faster than "Faster". | 780 of 2,520 fat-loss profiles. Test: *options are strictly increasing*. | High |
| N2 | Ages 16–17 are offered fat loss faster than 1 lb/week. "Steady" goes over above about 167 lb, and "Gentle" above about 286 lb. | Test: *minors are never offered > 1 lb/week*. | High |
| N3 | The pace the user picks is often not the pace the plan uses, because floors, ceilings, and caps change it silently. | 5,142 of 15,120 picks. Test: *picked pace is the plan's pace*. | High |
| N4 | The 7,000 kcal ceiling can push a 16-year-old past 1 lb/week while the explanation says "loss stays within 1 lb a week". Only reachable with inputs outside the UI limits (direct API or a corrupted profile). | Teen extreme profile: maintenance 8,350, target 7,000, 2.71 lb/week. Tests: *ceiling pushes a 16-year-old past 1 lb*, *explanation claims the limit*. | Medium |
| N5 | The engine lets manual macros go below the minor calorie floor. Only the macro editor UI blocks it. | Test: *manual macros can't go below the minor floor*. | Medium |
| N6 | Adults are silently clamped to 1,000 kcal and the pace is recalculated with no explanation. Many more plans sit under 1,200 or 1,500 with no warning. | 183 of 28,800 default adult plans land exactly on 1,000; 2,355 are under the warning lines. At the maximum requested pace, 2,400 of 7,200 hit 1,000. | High |
| N7 | A plan with 0 g protein or 0 g fat saves with no warning. | Tests: *zero-protein plan warns*, *zero-fat plan warns*. | Medium |
| N8 | Changing the goal weight in Settings doesn't update the plan's timeline. Progress and Plan also compute "goal date" from different starting weights. | Test: *timeline follows a goal-weight change*. `settings/page.tsx` ~307 and `stats.ts` `projectGoal`. | Medium |
| N9 | Activity is double counted: cardio minutes are added on top of steps that already include walking and running. | 10,000 steps plus 210 cardio min/week counts about 300 + 200 kcal for overlapping movement. `energyBreakdown` in `plan.ts`. | Medium |
| N10 | NaN macro values propagate through the engine to NaN calories. | Test: *NaN macros produce NaN calories*. | Low (also blocked in the database, D1) |

### Consent re-prompt (Phase 2)

Acceptance is stored correctly on the server (`account_consents`, written by `/api/account/consent` with the server's version). Re-prompts come from three causes. They are listed in order of how many people they likely affect.

| # | Cause | Evidence | Severity |
| --- | --- | --- | --- |
| C1 | **Four version bumps in 18 days.** `LEGAL_VERSION` went from 2026-11-13 to 11-18 to 11-30-2 to 11-30-3. Two of those bumps landed within a day of each other (commits `bba3d75` and `d859ecc`). Every bump re-prompts every user, by design. | `git log -G"LEGAL_VERSION = "`. | High (user-visible, and the biggest cause) |
| C2 | **Email-confirmation signups lose their acceptance.** The signup form saves acceptance only in that tab's `sessionStorage` (`auth-form.tsx:55`). The server record is written later by the app gate, in the same tab. Opening the confirmation link from the email starts a new tab with empty `sessionStorage`, so there's no record, and the person who just agreed is asked again. The same happens when the signup tab closes before the app loads. | Code trace: `auth-form.tsx` → `app-gate.tsx` lines 35 and 64–73. | High |
| C3 | **Open tabs after a deploy.** The browser compares the stored version against the version compiled into its own bundle (`hasAcceptedLegal`). A tab still running the previous build re-prompts until it reloads. There's no service worker, and `layout.tsx` actively unregisters old ones, so this is limited to tabs left open across a deploy. | Code trace: `legal.ts:16`, `app-gate.tsx:27`. | Low |

**Production evidence (read-only counts, run with your approval on Dec 3, 2026).** There are 7 accounts, and every one has a consent row. 5 are still on version `2026-11-18` and 2 are on the current `2026-11-30-3`. So 4 of the 6 onboarded users will be prompted again the next time they open the app. That confirms C1 as the main cause. No onboarded account lacks a consent row. C2 can't show up in these counts, because an affected person still ends up with a row after accepting a second time.

### Database permissions and integrity (D1 in Phase 1; S1 and D2 in Phase 5)

| # | Finding | Evidence | Severity |
| --- | --- | --- | --- |
| S1 | **`consume_ai_quota` can be called by anyone, including signed-out visitors, with any user ID.** Migration 0002 revoked it from the generic `public` role only, but Supabase grants `anon` and `authenticated` separately. It runs with elevated rights and writes rows into `ai_rate_limits`. The app no longer calls this function, so the impact is junk rows, not quota bypass. | `has_function_privilege` check on the local stack. Test: *retired consume_ai_quota cannot be called*. | Medium (misconfiguration of an elevated-rights function; fix with a migration that drops it) |
| D1 | The database accepts NaN, Infinity, and negative macros; negative body weight; negative steps; more than 24 hours of sleep; and a stored plan with a negative calorie target. | 6 expected-failure tests in *age gate and data integrity*. | Medium |
| D2 | **Health sync can erase a settings change.** `/api/health/ingest` reads all settings, then writes them back with no version check. A change saved in between is lost. The write also leaves `updated_at` unchanged, so other tabs can't detect it. | Tests: *health sync does not erase a settings change* (expected failure) and *health sync write leaves updated_at unchanged*. | Medium |

### Security and admin (Phase 5; A5 in Phase 3)

| # | Finding | Evidence | Severity |
| --- | --- | --- | --- |
| A1 | The admin email (`ADMIN_EMAILS` in `src/lib/admin.ts`) ships in the browser JavaScript. Server checks (allowlist plus MFA) still protect admin routes, so this reveals who to target rather than granting access. | Found in a built browser chunk. | Medium |
| A2 | Admin "act as user" runs the change first and writes the audit entry second. If the audit write fails, the change has already happened, the response is an error, and the admin's screen rolls back its view. | `src/app/api/admin/act/route.ts` lines 12–13. | Medium |
| A3 | Admin "act as user" passes payloads through without validation. Because it uses the service role (no row-level security), a food entry upserted with another account's entry ID moves that entry to the target account. It's admin-only, but it's a data-integrity hole. | `actAsUser` in `admin-server.ts`. | Low |
| A4 | When the Supabase URL or anon key is missing, production silently becomes the local demo, with no real accounts. | `src/lib/supabase/config.ts`, `auth.ts:19`. | Medium |
| A5 | Image attachments aren't checked: any string under 900 KB, including a remote URL or a non-image type, is forwarded to OpenAI. | `prepareAiAttachments` in `src/lib/ai/server.ts`. | Low |

### Billing (Phase 6, Stripe sandbox only)

| # | Finding | Evidence | Severity |
| --- | --- | --- | --- |
| B1 | Prices are found by lookup key and used without checking amount, currency, or interval. If a live price with the same key exists at a different amount, checkout uses it. Missing prices are created at checkout time, so two first checkouts at once can create duplicate products. | `ensurePrice` in `stripe-server.ts`. | High before live |
| B2 | Sandbox subscribers keep their paid plan after the switch to live. Live webhooks and sync ignore sandbox accounts ("unmatched"), so nothing ever downgrades them. The switch needs a reviewed migration step. | `syncCustomerSubscription` returns `"unmatched"`. | Critical before live |
| B3 | A webhook from the other mode returns HTTP 500, so Stripe retries it for days and reports the endpoint as failing. | Webhook route. | Medium |
| B4 | `past_due` keeps full access, and promotion codes are enabled at checkout. These may be intended. They're policy questions for you, not bugs. | `liveSubscription`, `createCheckout`. | Decision |

### Product consistency (Phases 2, 3, 6)

- Cloud AI is still an optional toggle, with "Turn this off to keep estimates on the built-in food list" copy in `legal.ts`, the legal gate, and Settings. It falls back to the rule-based `estimateFromConversation`. Your decision is to remove both.
- The nutrition prompt says "Never ask a second question", which conflicts with natural follow-ups.
- `.env.example` tells you to use a separate Supabase project for test and live, which conflicts with your one-project decision.

## Theoretical or low-risk notes

- `profile_is_eligible(uid)` can be called by anyone, signed in or not, for any account ID. It returns only whether that account's age is eligible, and requires knowing the ID. Low.
- A user can delete their own profile row through the API. Their next load recreates a blank profile. This only harms the user themselves. Low.
- The client sends earlier assistant turns in the conversation, so a user can fabricate them. This only affects that user's own estimates, and usage is still counted per request. Low; Phase 3 moves history server-side or signs it.
- The production Content Security Policy allows inline scripts (`'unsafe-inline'`). Next.js supports nonces, at the cost of dynamic rendering. This is a trade-off for Phase 5.
- 2 lint warnings about hook dependencies. Low.

## Verified as working (local database, real user tokens)

- Signed-out visitors read no profiles.
- A user cannot read another user's profile, billing, or consent rows.
- A user cannot change another user's profile.
- A user cannot write into another user's food log, either directly or through `save_food_meal`.
- A user cannot take over another user's food entry ID.
- A user can read their own billing row and cannot change or create it.
- A user cannot record their own legal acceptance.
- Plan, billing, and legal keys written into settings are stripped.
- A user cannot change their profile email.
- `consume_plan_usage`, `claim_billing_checkout`, and `release_billing_checkout` are server-only.
- A user cannot read the admin audit log, usage counters, Stripe events, or checkout claims.
- The saved-meal cap is enforced in the database.
- The age gate rejects ages under 16, and negative food calories are rejected.
