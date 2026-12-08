# Phase 6: Stripe readiness

Status: code hardening done in the repo. Sandbox-to-live SQL is in `sandbox-billing-archive.sql` for manual review only. Policy decisions (grace period, refunds, disputes) remain open.

## Implemented

### Price catalog safety (`src/lib/stripe-catalog.ts`, `ensureCatalog` in `stripe-server.ts`)

- Lookup keys `simplyfit_paid_monthly` and `simplyfit_unlimited_monthly` must be **active**, **USD**, **monthly**, and **$12.00 / $29.00** respectively.
- **Test mode:** missing prices are still created automatically (sandbox convenience).
- **Live mode:** missing or mismatched prices throw `StripeCatalogError` with a clear message. Live checkout will not create products.
- Tests: `tests/stripe-catalog.test.ts`.

### Webhook mode mismatch (finding B3)

- Events from the other Stripe mode (test events while the server uses live keys, or the reverse) now return `{ received: true, ignored: true }` with HTTP 200 instead of HTTP 500, so Stripe does not retry for days.

### Per-customer webhook serialization

- `runBillingCustomerWork` in `src/lib/billing-customer-queue.ts` queues `syncCustomerSubscription` per customer on one instance.
- Tests: `tests/billing-customer-queue.test.ts`.
- Limitation: separate server instances can still overlap until a database lock is added.

### Admin visibility

- `GET /api/admin/billing/webhooks` lists recent `stripe_events` rows that are `pending` or have an `error`.
- Admin page button: **Show webhook issues**.

### Sandbox-to-live migration (manual)

- `docs/launch-hardening/sandbox-billing-archive.sql` archives sandbox `billing_accounts` rows and moves non-`granted` sandbox subscribers to Free with cleared Stripe IDs.
- **Do not run against production** until you have a backup and have tested on a copy. This addresses finding B2 (sandbox subscribers keeping paid access after a live key swap).

### Environment docs

- `.env.example` updated for one Supabase project, `ADMIN_EMAILS`, live price requirements, and pointer to this doc.

## Still needs your decisions (unchanged)

- Grace period while `past_due` (access continues today).
- Refunds for duplicate charges, cancellation, and deletion.
- Whether disputes or refunds remove access.
- Promotion codes (on at checkout).
- Stripe Tax and the "Unlimited" plan name.

## Live runbook (when you switch keys)

1. Back up `billing_accounts` in Supabase.
2. Run `sandbox-billing-archive.sql` on a staging copy; verify granted accounts and Free downgrades.
3. Create live Stripe prices with the correct lookup keys and amounts.
4. Point `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` at live mode in Vercel.
5. Deploy this code (catalog validation + webhook ignore + admin webhook list).
6. Run **Check Stripe billing** and **Show webhook issues** in Admin.
7. Complete one full sandbox lifecycle (signup → checkout → renew → cancel) before touching live cards.

## Verification

- `tests/stripe-catalog.test.ts`, `tests/billing-customer-queue.test.ts`, `tests/billing-safety.test.ts` (includes `shouldIgnoreStripeWebhook` for finding B3).
- `billingFailure` surfaces `StripeCatalogError` messages to checkout/portal callers.
- End-to-end Stripe sandbox flows are manual (test clocks and cards).

### Automated check (Dec 7)

```bash
npx vitest run tests/stripe-catalog.test.ts tests/billing-customer-queue.test.ts tests/billing-safety.test.ts
```

Expected: all tests pass (13+ in billing-safety after B3 helper test).