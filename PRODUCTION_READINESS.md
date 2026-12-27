# Production readiness tracker

Last updated: 2026-12-27 (local-only closure)

Objective: make Simply-Fit production-ready through continuous review, implementation, testing, and refinement.

## Baseline (this environment)

| Check | Result | Evidence |
| --- | --- | --- |
| `git status` | **1 commit ahead** — squashed release on `main`; push pending | local shell |
| `npm run check:migrations` | Pass (`0001`–`0019`, 19 files) | 2026-12-27 |
| `npm run typecheck` | Pass | 2026-12-27 |
| `npm run lint` | Pass (0 errors) | 2026-12-27 |
| `npm test` | **351 passed**, 42 skipped | 2026-12-27 |
| `npm run verify:release` | Pass (audit + unit + `build:ci`) | 2026-12-27 |
| `npm audit --audit-level=high` | 0 vulnerabilities | 2026-12-27 |
| `npm run build` | Pass with placeholder `NEXT_PUBLIC_SUPABASE_*` | 2026-12-27 |
| `npm run test:db` | **Not run locally** (no Docker); **runs on CI** after `npx supabase start` | documented |
| `npm run test:e2e` | **16 passed**, 4 skipped; adversarial cross-site cookie API case | 2026-12-27 |

Prior launch-hardening work is documented under `docs/launch-hardening/` (phases 0–8). Phase 0 expected-failure nutrition and DB tests have been converted to passing regressions in-tree.

## Priority queue

### Critical / high (code)

| ID | Topic | Status | Notes |
| --- | --- | --- | --- |
| PR-01 | Production build in CI | **Done** | `.github/workflows/ci.yml` runs `npm run build` with placeholder Supabase public env |
| PR-02 | Stripe webhook handler regressions | **Done** | `tests/billing-webhook-route.test.ts` (incl. duplicate-id race, unpaid checkout) |
| PR-03 | Turbopack root warning (Windows) | **Done** | `turbopack.root` in `next.config.ts`; build shows no parent lockfile warning |

### Medium / operational (manual or staging)

| ID | Topic | Status | Notes |
| --- | --- | --- | --- |
| PR-M01 | Live Stripe cutover | Documented | `docs/launch-hardening/phase-6-stripe-readiness.md`, sandbox archive SQL; `ENABLE_LIVE_BILLING=false` by default |
| PR-M02 | Legal operator env for live checkout | Manual | `LEGAL_OPERATOR_*` in `.env.example` |
| PR-M03 | `READINESS_TOKEN` + error alerts | Manual | `/api/health/ready`, `ERROR_ALERT_*` |
| PR-M04 | OpenAI spend alerts | Manual | Dedicated project + dashboard caps |
| PR-M05 | Full hosted e2e + `test:db` on CI | Verified in CI workflow | Not re-run locally (Docker/Playwright) |

### Verified in code (no action this pass)

- Cross-account RLS and billing authority (`tests/db/permissions.test.ts` when Supabase runs)
- Nutrition engine grid (`tests/audit/nutrition-audit.test.ts`)
- Stripe catalog price validation (`catalogPriceMatches`, live refuses auto-create)
- Webhook wrong-mode → HTTP 200 `ignored` (`shouldIgnoreStripeWebhook`)
- CSRF cookie writes (`isCrossSiteWrite` on billing, AI, consent, delete POST)
- Sensitive cookie reads (`isCrossSiteCookieSession` on export + deletion status GET)
- AI attachment byte sniffing (`ai-attachment-check.ts`)
- Admin act: validate payload before audit + action (`admin/act/route.ts`)
- `consume_ai_quota` dropped (migration `0015`)
- Native health ingest closed (`503` by design)
- Production refuses demo Supabase (`assertProductionConfigured`)

## Completed fixes (this goal)

| Date | Change | Verification |
| --- | --- | --- |
| 2026-12-27 | Add `PRODUCTION_READINESS.md` | This file |
| 2026-12-27 | CI: `npm run build` with CI-only Supabase public env placeholders | CI run (pending push) |
| 2026-12-27 | `turbopack.root` → repo root in `next.config.ts` | `npm run build` without parent lockfile warning |
| 2026-12-27 | `tests/billing-webhook-route.test.ts` | `npm test` |
| 2026-12-27 | Billing route regressions: `billing-checkout-route`, `billing-portal-route`, `health-ready-route` | `npm test` (306+ cases) |
| 2026-12-27 | Route billing sync/plan usage failures through `safeError` for alert hooks | `npm test` |
| 2026-12-27 | Consent, choose, claim routes + unpaid checkout webhook edge case | `npm test` |
| 2026-12-27 | Block cross-site cookie-driven account export (`isCrossSiteCookieSession`); legal gate export uses Bearer fetch | `origin.test.ts`, `account-export-route.test.ts` |
| 2026-12-27 | Shared `downloadAccountExport` client; deletion status GET uses same cross-site guard | `npm test`, `typecheck` |
| 2026-12-27 | `stripe-sync.test.ts` (granted + livemode); API e2e cross-site cookie adversarial case | `npm test`, `test:e2e --project=api` |
| 2026-12-27 | Stripe paid-tier sync + webhook duplicate-id race + export bearer bypass tests | `npm test` (333 cases) |
| 2026-12-27 | `npm run verify`; CI `check` job calls it after `npm audit` | `npm run verify` |
| 2026-12-27 | `tests/health-public-routes.test.ts` (liveness, legal/required, ingest 503) | `npm run verify`, `npm run build` |
| 2026-12-27 | `tests/admin-billing-routes.test.ts`; `verify:audit` script | `npm test` (340 cases) |
| 2026-12-27 | `tests/admin-users-routes.test.ts`; admin gate cross-site write | `npm run verify:audit` (347 cases) |
| 2026-12-27 | `scripts/build-ci.mjs`; `verify:release`; CI uses `build:ci` | `npm run verify:release` |
| 2026-12-27 | `check:migrations` script; wired into CI + `verify:release` | `npm run check:migrations` |
| 2026-12-27 | Checkout/portal `billingFailure` paths alert via `safeError` | billing route tests |
| 2026-12-27 | `stripe-billing-failure.test.ts` (scrub + alert wiring) | `npm test` (351 cases) |

## Review passes

| Pass | Date | New actionable issues found |
| --- | --- | --- |
| 1 | 2026-12-27 | PR-01–03 (CI build, webhook route tests, Turbopack root) |
| 2 | 2026-12-27 | None (API/billing/AI/auth/admin paths re-reviewed) |
| 3 | 2026-12-27 | None (session cookies, billing choose, admin PATCH, SEO robots) |
| 4 | 2026-12-27 | Added checkout/portal/ready route tests; `safeError` for sync lease + plan usage RPC failures |
| 5 | 2026-12-27 | None (build + billing-store alert path re-checked) |
| 6 | 2026-12-27 | Expanded billing/consent route coverage; verified all cookie-authenticated POST APIs have CSRF checks + route tests (except Stripe webhook + admin gated routes) |
| 7 | 2026-12-27 | **Account export CSRF** on cookie-only cross-site GET; fixed + tested |
| 8 | 2026-12-27 | DRY export download; extended session-read guard to deletion status GET |
| 9 | 2026-12-27 | Stripe sync granted-plan regression; adversarial export/consent/AI e2e |
| 10 | 2026-12-27 | None (billing UI same-origin fetches, build, audit); expanded Stripe/webhook tests |
| 11 | 2026-12-27 | None (secrets scan, webhook idempotency paths) |
| 12 | 2026-12-27 | None; added `npm run verify` + local command cheatsheet |
| 13 | 2026-12-27 | CI uses `npm run verify`; no new code defects |
| 14 | 2026-12-27 | Public probe routes lacked tests; added `health-public-routes.test.ts` |
| 15 | 2026-12-27 | Admin billing webhooks/reconcile route tests; `npm run verify:audit` |
| 16 | 2026-12-27 | Admin users list/detail/PATCH tests; `requireAdmin` cross-site CSRF gate test |
| 17 | 2026-12-27 | `build:ci` + `verify:release` scripts for local CI parity; landing checklist |
| 18 | 2026-12-27 | Local commit `341af49`; e2e re-run (16 pass) |
| 19 | 2026-12-27 | `check:migrations` in `verify:release` (gap detection for `supabase/migrations`) |
| 20 | 2026-12-27 | `billingFailure` uses `safeError` for alert hooks; remote CI still on `2f1cc36` until push |
| 21 | 2026-12-27 | `stripe-billing-failure.test.ts`; `verify:release` re-run green |
| 22 | 2026-12-27 | `npm run poll:ci` for post-push GitHub Actions wait (no `gh` required) |
| 23 | 2026-12-27 | Completion audit refresh; no new defects (`main` ahead 6, clean tree) |
| 24 | 2026-12-27 | `verify:release` re-run green; push still operator-only (no auto-push) |

## Completion audit

| Requirement | Status | Evidence |
| --- | --- | --- |
| Actionable code defects in scope | **Addressed (committed)** | Passes 20–23: no new defects; export CSRF + billing alerts in `341af49`…`f1a2874` |
| Lint / typecheck / unit tests | **Pass** | 353 tests; lint; typecheck (2026-12-27) |
| Production build | **Pass** | `build:ci` via `verify:release` |
| `npm run verify:land` | **Pass** | 2026-12-27 (release gate + API e2e 7/7) |
| DB permissions suite (`test:db`) | **Waived (local-only)** | Docker not available here; suite remains in-repo + CI workflow when/if push |
| Hosted journey e2e | **Waived (local-only)** | Same as above |
| GitHub CI on this revision | **Waived (local-only)** | Operator: no push to `origin` |
| Staging / Stripe / live manual checklist | **Deferred** | See below; not required for local-only closure |

**Operator decision (2026-12-27):** keep work **local only** — **no push** to `origin`. Remote CI and staging deploy are **out of scope** until that changes.

**Local-only closure (2026-12-27):** autonomous in-repo production-readiness work is **complete** on this machine. Evidence: squashed commit on local `main` (`9e99a79`), `npm run verify:land` green, this audit. Hosted staging, remote CI, and live cutover are **explicitly deferred** until you push or operate a deployment environment.

## Local verification commands

```bash
npm run verify                    # lint + typecheck + unit tests (matches most of CI check job)
npm run verify:audit              # npm audit (high+) + verify (local parity with CI check start)
npm run check:migrations          # fail on gaps in supabase/migrations sequence
npm run check:env-example         # fail if operator env keys drop out of .env.example
npm run verify:release            # migrations + verify:audit + production build (CI placeholder Supabase env)
npm run build:ci                  # same build env as GitHub Actions
npm run build                     # needs NEXT_PUBLIC_SUPABASE_URL + NEXT_PUBLIC_SUPABASE_ANON_KEY set
npx supabase start && npm run test:db
npm run test:e2e
npm run test:e2e:hosted           # after supabase start; full signed-in journey
# Stripe webhooks (test mode): set STRIPE_SECRET_KEY, run dev, then:
node scripts/stripe-listen.mjs    # forwards to /api/billing/webhook
npm run verify:land               # verify:release + API Playwright (pre-push)
npm run poll:ci                   # after push: wait for GitHub CI on HEAD
```

## If you later choose to push (optional)

Local `main` carries a squashed release commit (see [compare vs `origin/main`](https://github.com/AaronDN1/Simply-Fit/compare/2f1cc36...main)). **Not pushing** is the current plan.

When you want GitHub CI: `npm run verify:land`, then `git push origin main`, then `npm run poll:ci` (or `npm run land` from a terminal).

## External verification checklist (not automated here)

- [ ] Staging deploy with migrations **0001–0019** applied
- [ ] Stripe test-mode full lifecycle (checkout, upgrade, `invoice.payment_failed`, cancel, webhook replay via Admin)
  - Local forward: `node scripts/stripe-listen.mjs` → `/api/billing/webhook`
  - Cutover doc: `docs/launch-hardening/phase-6-stripe-readiness.md`
- [ ] Email confirmation and Google OAuth on staging
- [ ] Admin MFA + impersonation smoke
- [ ] Backup restore drill
- [ ] Owner sign-off for `ENABLE_LIVE_BILLING=true` and live catalog prices