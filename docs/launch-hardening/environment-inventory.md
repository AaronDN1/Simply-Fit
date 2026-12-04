# Environment variable inventory

Phase 0 audit. Only names are recorded here, never values.

`.env.local` is ignored by git (`.gitignore` line 8: `.env*.local`). The project is not linked to the Vercel CLI, so production values were not inspected. Check them in the Vercel dashboard under Project → Settings → Environment Variables.

## Variables the code reads

| Variable | Exposed to browser | Local `.env.local` | In `.env.example` | Read in |
| --- | --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | set | yes | `src/lib/supabase/config.ts` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Yes | set | yes | `src/lib/supabase/config.ts` |
| `SUPABASE_SERVICE_ROLE_KEY` | No | set | yes | `src/lib/supabase/server.ts` |
| `NEXT_PUBLIC_SITE_URL` | Yes | set | yes | `src/lib/auth.ts`, `src/lib/stripe-server.ts` |
| `OPENAI_API_KEY` | No | set | yes | `src/lib/ai/server.ts` |
| `OPENAI_MODEL` | No | set | yes (default shown) | `src/lib/ai/server.ts` |
| `OPENAI_REASONING_EFFORT` | No | set | yes (default shown) | `src/lib/ai/server.ts` |
| `STRIPE_SECRET_KEY` | No | set | yes | `src/lib/stripe-server.ts` |
| `STRIPE_WEBHOOK_SECRET` | No | set | yes | `src/app/api/billing/webhook/route.ts` |
| `STRIPE_WEBHOOK_SECRET_LOCAL` | No | set | yes | `src/app/api/billing/webhook/route.ts` |
| `RESEND_API_KEY` | No | not present | yes | `src/lib/mail.ts` |
| `EMAIL_FROM` | No | not present | yes | `src/lib/mail.ts` |
| `ERROR_ALERT_WEBHOOK` | No | not present | yes | `src/lib/safe-log.ts` |

`NODE_ENV` is also read. Next.js sets it.

## What happens when each one is missing

| Variable | Behavior when missing | Fails safe? |
| --- | --- | --- |
| Supabase URL or anon key | `isSupabaseConfigured` is false, so `authMode` becomes `"demo"`. The production site would quietly run as a local-storage demo with a "Try the demo" button and no real accounts. | **No.** This is a confirmed finding: it should fail loudly in production. |
| `SUPABASE_SERVICE_ROLE_KEY` | Consent, AI, billing, admin, and health routes return 501 or 503 with a clear message. | Yes |
| `NEXT_PUBLIC_SITE_URL` | Redirects and Stripe return URLs use the request origin instead. On Vercel preview URLs that may be acceptable. In production it should be set so emails and Stripe always return to the canonical domain. | Mostly |
| `OPENAI_API_KEY` | Cloud AI requests return 503 "AI is unavailable right now." Today the client then falls back to the rule-based estimator, which is planned for removal. | Yes |
| `OPENAI_MODEL` | Defaults to `gpt-5.4-mini`. | Yes |
| `OPENAI_REASONING_EFFORT` | Defaults to `low`. An unrecognized value also becomes `low`. | Yes |
| `STRIPE_SECRET_KEY` | Checkout and portal return "Payments aren't configured yet." The key's `sk_test_`/`sk_live_` prefix decides which billing mode is current. | Yes |
| `STRIPE_WEBHOOK_SECRET` | Webhooks are rejected unless `_LOCAL` is set. | Yes |
| `STRIPE_WEBHOOK_SECRET_LOCAL` | Optional. When it is set, a signature from either secret is accepted. In production this should normally be unset, so only the dashboard endpoint secret is trusted. | Check in Vercel |
| `RESEND_API_KEY`, `EMAIL_FROM` | Disabling an account refuses to proceed, because the user must be told by email. Nothing else sends mail from the app. Supabase sends auth mail separately. | Yes |
| `ERROR_ALERT_WEBHOOK` | Errors are logged to the console only. Only `https://` URLs are used. | Yes, but there are no alerts |

## Mismatches to resolve

1. **`.env.example` tells you to use a separate Supabase project for test keys and live keys.** That conflicts with your decision to keep one Supabase project. The billing code already separates sandbox and live accounts with the `stripe_livemode` column. The example file should be rewritten in Phase 6 to describe the one-project setup.
2. **The Supabase demo fallback should not be reachable in production.** Phase 5 makes a production build without Supabase configuration fail loudly, not silently become a demo.
3. **`ERROR_ALERT_WEBHOOK` and `RESEND_API_KEY`/`EMAIL_FROM` are not set locally.** Confirm whether they are set in Vercel production. Without the email settings, the admin "disable account" action cannot run.

## Manual checks for you in Vercel (Production environment)

- Confirm all four Supabase and site variables are present.
- Confirm `STRIPE_SECRET_KEY` currently starts with `sk_test_` (sandbox) and that `STRIPE_WEBHOOK_SECRET` belongs to the sandbox webhook endpoint.
- Confirm whether `STRIPE_WEBHOOK_SECRET_LOCAL` is set in production. It normally should not be.
- Confirm whether `RESEND_API_KEY`, `EMAIL_FROM`, and `ERROR_ALERT_WEBHOOK` are set.
- Confirm `SUPABASE_SERVICE_ROLE_KEY` and `STRIPE_SECRET_KEY` are marked **Sensitive** and scoped to the environments that need them.
