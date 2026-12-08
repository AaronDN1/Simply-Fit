# Phase 8: QA and go-live

Status: **complete in repo** (Dec 2026). Automated Playwright + Vitest evidence below. **Live Stripe** and several manual matrix rows still need your sign-off before charging real cards.

## Automated evidence

| Check | Command | Result (local `main`) |
| --- | --- | --- |
| Unit / route tests | `npm test` | **253 passed**, 38 skipped (291 total) |
| Playwright (CI default) | `npm run test:e2e` | **9 passed**, 2 skipped (demo persona) |
| Playwright (production) | `npm run test:e2e:production` | **2 passed** vs `https://www.smplyfit.com` |
| Playwright (hosted auth) | `npm run test:e2e:hosted` | Requires Docker + `supabase start`; sets `E2E_EMAIL` / `E2E_PASSWORD` |
| Playwright (browser demo) | `PLAYWRIGHT_DEMO=1` + blank `E2E_SUPABASE_*` | Optional; exercises localStorage demo path |
| DB integration | `npm run test:db` | Requires Docker + local Supabase |
| Typecheck / lint / build | `npm run typecheck`, `lint`, `build` | Build uses real `.env.local`; CI uses stub Supabase |
| Dependency audit | `npm audit --audit-level=high` | In CI workflow |
| Production liveness | `GET https://www.smplyfit.com/api/health` | `{"ok":true}` |

### Playwright projects

| Project | Purpose |
| --- | --- |
| `api` | `/api/health`, `/api/legal/required`, signed-out AI → **401**, origin behavior |
| `desktop-chrome` / `mobile-chrome` | Marketing + auth shell |
| `hosted` | Real sign-in against local Supabase (`scripts/e2e-hosted.mjs`) |
| `production` | Smoke against production URL (`PLAYWRIGHT_SKIP_SERVER=1`) |

Default e2e dev server uses placeholder Supabase URL/anon key (same idea as CI) so API adversarial tests expect **401** without cookies. This hides **Explore with sample data**; use hosted or `PLAYWRIGHT_DEMO` for persona flows.

## Production database

Migrations **0001–0014** applied on project `pngazpqzerhillahhyjc` (through weight source `0014` and admin audit status `0013`).

## Launch-hardening phase checklist

| Phase | Theme | Repo status |
| --- | --- | --- |
| 0–2 | Findings, consent, AI-first | Shipped earlier |
| 1 | Nutrition engine / policy | Shipped (see `phase-1-nutrition-engine.md`) |
| 3 | Food AI | Partial (USDA spike, Turnstile, cost breaker — see `phase-3-food-ai.md`) |
| 4 | Training AI | Complete (`phase-4-training-ai.md`) |
| 5 | Security & data | Complete; CSP nonce deferred (`phase-5-security-and-data.md`) |
| 6 | Stripe readiness | Complete in code; **policy decisions open** (`phase-6-stripe-readiness.md`) |
| 7 | Operations | Health, Dependabot, audit CI, **ERROR_ALERT_EMAIL** (`phase-7-operations.md`) |
| 8 | QA & go-live | This doc + Playwright |

## Manual QA matrix

Use **Stripe test mode** on production or a preview with test keys. Record pass/fail in the **Sign-off** column before live billing.

| Persona | What to verify | Sign-off |
| --- | --- | --- |
| New user | Signup → onboarding → today; legal gate if versions bump | ☐ |
| Returning | Sign-in → today → log food, weight, workout | ☐ |
| Free | AI meal / training draft limits enforced | ☐ |
| Paid | Checkout (test card) → portal → cancel at period end | ☐ |
| Admin | MFA → directory → impersonate → exit; billing reconcile; webhook issues | ☐ |
| Adversarial | Signed-out `POST /api/ai/*` → 401; cross-site cookie write → 403 | ☐ (API covered by e2e) |
| Health import | Manual weight wins over Health sync after `0014` | ☐ |
| Alerts | Trigger a server error; confirm **ERROR_ALERT_EMAIL** delivery | ☐ |

Gaps intentionally **not** automated: live admin MFA, real Stripe live mode, full nutrition audit grid (long-running Vitest).

## Open risks / decisions

- Phase 6 policy: `past_due` access, refunds, disputes, promos, tax (`phase-6-stripe-readiness.md`).
- Sandbox → live: run `sandbox-billing-archive.sql` on a backup copy first.
- Phase 3: USDA spike, Turnstile, cost circuit breaker (partial).
- CSP: `unsafe-inline` scripts in production (Phase 5 deferred).
- Supabase Pro backups (optional).

## Live-mode runbook (approval required)

1. Complete sandbox lifecycle and manual matrix above.
2. Create live prices ($12 / $29 lookup keys) in Stripe.
3. Run archive SQL on staging; verify Free downgrades and `granted` preserved.
4. Swap Stripe env vars to live; redeploy Vercel.
5. Admin: Check Stripe billing + Show webhook issues.
6. One real-card smoke test on your own account; monitor `ERROR_ALERT_EMAIL`.

## Error alerts (Option A)

Vercel production must have:

- `ERROR_ALERT_EMAIL` — inbox for server errors
- `RESEND_API_KEY` + `EMAIL_FROM` — already required for account mail

Deploy must include `src/lib/safe-log.ts` + `src/lib/mail.ts` (`sendErrorAlertEmail`).

## Deploy note

Push latest `main` so Vercel runs CI (`npm test`, `npm run test:e2e`, build). Confirm production env vars (especially `ERROR_ALERT_EMAIL`, `ADMIN_EMAILS`, `NEXT_PUBLIC_SITE_URL=https://www.smplyfit.com`).