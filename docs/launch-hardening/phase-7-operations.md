# Phase 7: Operational readiness

Status: repo-side pieces are in place (Dec 7). External monitors and webhooks are configured in Vercel, Supabase, Stripe, and your alert channel — not in git.

## In the repo

| Piece | Location | Purpose |
| --- | --- | --- |
| Error alerts | `src/lib/safe-log.ts` + `ERROR_ALERT_EMAIL` (Resend) | Optional email to you; same inbox on phone and desktop. Optional `ERROR_ALERT_WEBHOOK` for a second destination. |
| Liveness probe | `GET /api/health` | Returns `{ ok: true }` with `Cache-Control: no-store`. Use for uptime checks. |
| Dependency updates | `.github/dependabot.yml` | Weekly npm and GitHub Actions PRs. |
| CI audit | `.github/workflows/ci.yml` | `npm audit --audit-level=high` on every push/PR. |
| Tests | `tests/safe-log.test.ts` | Hook fires only for `https://` URLs; body is redacted. |

## Configure outside the repo

### Error alerts (email — recommended)

1. In Vercel production, set **`ERROR_ALERT_EMAIL`** to your address (e.g. your Gmail).
2. Ensure **`RESEND_API_KEY`** and **`EMAIL_FROM`** are already set (same as billing disable mail).
3. **Test:** after deploy, trigger one safe server error in preview or wait for a real webhook failure; you should get one plain-text mail with **Where:** and **Detail:** lines only.

Optional: set **`ERROR_ALERT_WEBHOOK`** to an HTTPS URL for a duplicate alert (Slack/Discord may need a formatter).

### Uptime (free tier)

Monitor these URLs every 1–5 minutes (e.g. UptimeRobot, Better Stack free tier):

| URL | Expect |
| --- | --- |
| `https://www.smplyfit.com/api/health` | HTTP 200, body contains `"ok":true` |
| `https://www.smplyfit.com/login` | HTTP 200 |

Alert on two consecutive failures from multiple regions if your provider allows it.

### Stripe webhook health

- Stripe Dashboard → Webhooks → your endpoint → check recent delivery success.
- In Simply Fit **Admin** → **Show webhook issues** (pending or errored `stripe_events` rows).

### OpenAI spend

- OpenAI project dashboard: monthly budget + email alert (already noted in `.env.example`).
- Optionally extend `ERROR_ALERT_WEBHOOK` later for a custom spend cron (not in scope here).

### Supabase

- Dashboard → Database → backups (plan-dependent).
- Optional: log drain or metrics on auth errors and DB CPU (Pro features).

---

## Runbooks

### Roll back a bad deploy (Vercel)

1. Vercel → Project → Deployments.
2. Find the last good production deployment → **Promote to Production**.
3. If a migration shipped with the bad deploy, **do not** auto-revert SQL without a written downgrade. Fix forward or restore from backup.
4. Confirm `/api/health` and sign-in on production.

### Incident: site up but billing broken

1. Check Stripe webhook delivery and **Admin → Show webhook issues**.
2. Confirm `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` match the same mode (test vs live) and match `billing_accounts.stripe_livemode` expectations.
3. Run **Admin → Check Stripe billing** for mismatches.
4. See [`phase-6-stripe-readiness.md`](./phase-6-stripe-readiness.md).

### Incident: users cannot sign in

1. Supabase Dashboard → Authentication → logs.
2. Confirm `NEXT_PUBLIC_SUPABASE_URL` and anon key in Vercel match the project.
3. Check auth redirect URLs include `https://www.smplyfit.com/auth/callback` (and www/non-www as you use).

### Incident: AI meal or coach failures

1. Vercel function logs filtered by `/api/ai/`.
2. OpenAI status page and project rate limits.
3. Supabase `ai_usage` for cap hits (service role / SQL editor).

### Support triage (you)

1. Identify user email and approximate time.
2. Admin → search user → impersonate only after MFA; reproduce.
3. Account disable requires Resend (`RESEND_API_KEY`, `EMAIL_FROM`) and Stripe cancel to succeed together.

---

## What lives where (config map)

| Concern | In repo | Vercel | Supabase | Stripe | OpenAI |
| --- | --- | --- | --- | --- | --- |
| App code & CI | ✓ | deploy | — | — | — |
| Auth & data | migrations, RLS tests | public URL/keys | project, RLS, backups | — | — |
| Admin allowlist | logic | `ADMIN_EMAILS` | `app_metadata.role` | — | — |
| Billing | routes, webhooks | Stripe secrets | `billing_accounts` | products, prices, webhooks | — |
| AI | routes, limits | `OPENAI_API_KEY` | `ai_usage` RPC | — | budget alerts |
| Legal versions | `src/lib/legal.ts` | — | consent tables | — | — |
| Alerts | `safeError` | `ERROR_ALERT_WEBHOOK` | optional logs | webhook dashboard | usage alerts |
| Uptime | `/api/health` | — | — | — | — |

---

## Phase 7 verification checklist

- [ ] CI green on `main` (includes `npm audit --audit-level=high`).
- [ ] Dependabot enabled on the GitHub repo (Settings → Code security).
- [ ] `ERROR_ALERT_EMAIL` set in production (with Resend); one test alert received.
- [ ] Uptime monitor on `/api/health` (and optionally `/login`).
- [ ] Stripe webhook dashboard shows no sustained 4xx/5xx after deploy.
- [ ] OpenAI budget alert configured.

Open decision from Phase 0 canvas: whether to move to Supabase Pro (~$25/mo) for PITR backups before live billing.