# Production readiness

Updated 2026-12-27. Local changes are ready for integration testing. Deployment requires separate approval. Keep Stripe in test mode and live billing disabled.

See the [six-phase implementation plan](docs/production-plan.md) and [release checklist](docs/launch-hardening/phase-8-qa-go-live.md).

## Local verification

| Check | Result |
| --- | --- |
| Migration sequence and environment template | Passed through 0020 |
| Lint, TypeScript and unit tests | Passed, 364 tests. The 44 local Supabase tests require Docker. |
| Dependency audit | No reported vulnerabilities |
| Optimized build | Passed with Webpack on Windows. Linux CI uses the default Next.js bundler. |
| Optimized API and public browser suite | 19 passed across API, desktop Chrome, mobile Chrome and mobile WebKit. Four demo cases ran separately. |
| Demo on desktop and mobile Chrome | All four passed |
| Landing page JS | 321 KiB encoded in a local desktop run. CI checks a 750 KiB ceiling. Measure production performance separately. |
| Temporary PostgreSQL with simulated Auth | Applied migrations 0001 through 0020. Checked email sync, isolation, suspended reads and writes, log ownership and readiness execution permissions. |

## Before rollout

1. Require a green CI run on the release commit. Run the full Supabase database suite and fresh-account Chrome and WebKit journeys. Docker was unavailable locally.
2. Verify a backup restore. Apply [0020](supabase/migrations/0020_account_integrity.sql) to staging before the application. Compare Auth and profile email counts, confirm the backfill and test sign-in, account switching, recovery, Google, admin MFA, suspension and reactivation.
3. Review the updated disclosures and legal operator configuration with the launch owner. Existing users will be asked to accept the revised agreements. Verify access to export, deletion, sign-out and billing management before acceptance.
4. Check manual logging, old nutrition dates, large downloads and mobile accessibility. Initial meal history covers the last 30 days plus today. Earlier dates load on demand.
5. Exercise test-mode checkout, portal, cancellation, failed payments, upgrades, refunds and webhook replay. Reconcile legacy Stripe customers without a verified account owner manually. Verify AI eligibility, unit costs and provider spend alerts with test data.
6. Check alert delivery, private readiness, public health and analytics payloads in staging. Record the commit, migration state, metrics and sign-off. Native health imports remain disabled.
7. After approval, back up production, apply the reviewed migration, deploy and repeat smoke checks. On failure pause traffic to affected features, roll the app back to the previous verified release and check access controls again. Preserve the new database protections. For a data issue, stop writes and validate a restore in isolation before recovery.

No live cutover is included. The [Stripe runbook](docs/launch-hardening/phase-6-stripe-readiness.md) is for a separately authorized change.
