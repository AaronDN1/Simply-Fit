# Phase 8: QA and go-live

Status: in progress. Automated evidence is below; full Playwright personas are not in the repo yet. **Live Stripe** still requires your explicit approval after sandbox QA.

## Automated evidence (run on `main`)

| Check | Command | Last known |
| --- | --- | --- |
| Unit / route tests | `npm test` | 248+ passing; DB tests need Docker + `npm run test:db` |
| Typecheck | `npm run typecheck` | clean |
| Lint | `npm run lint` | 0 errors (2 hook warnings) |
| Build | `npm run build` | production build with stub Supabase env in CI |
| Dependency audit | `npm audit --audit-level=high` | high: clean |
| Production liveness | `GET https://www.smplyfit.com/api/health` | `{"ok":true}` |
| Production legal API | `GET /api/legal/required` | JSON versions |

## Manual QA matrix (before live billing)

Use **Stripe test mode** on production deploy or a preview with test keys.

| Persona | Paths to exercise |
| --- | --- |
| New user | Signup → onboarding → today; legal gate |
| Returning | Sign-in → today → log food / weight / workout |
| Free | AI meal limit; training draft limit |
| Paid | Checkout (test card) → portal → cancel at period end |
| Admin | MFA → directory → impersonate → exit; billing reconcile; webhook issues |
| Adversarial | Signed-out POST to `/api/ai/*` → 401; wrong-origin cookie write → 403 |

## Open risks / decisions

- Phase 6 policy: `past_due` access, refunds, disputes, promos, tax (see `phase-6-stripe-readiness.md`).
- Sandbox → live: run `sandbox-billing-archive.sql` on a backup copy first.
- Phase 3: USDA spike, Turnstile, cost circuit breaker (partial).
- CSP: `unsafe-inline` scripts in production (Phase 5 deferred).
- Supabase Pro backups (optional).

## Live-mode runbook (approval required)

1. Complete sandbox lifecycle and manual matrix above.
2. Create live prices ($12 / $29 lookup keys).
3. Run archive SQL on staging; verify Free downgrades and `granted` preserved.
4. Swap Stripe env vars to live; redeploy.
5. Admin: Check Stripe billing + Show webhook issues.
6. One real-card smoke test on your own account, then monitor `ERROR_ALERT_EMAIL`.

## Error alerts (Option A)

Vercel production must have:

- `ERROR_ALERT_EMAIL` — your inbox
- `RESEND_API_KEY` + `EMAIL_FROM` — already required for disable-account mail

If you only set the email variable without this code deploy, alerts will not send until the latest `safe-log` + `mail` changes are live.