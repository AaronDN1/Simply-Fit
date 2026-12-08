# Release plan and go-live gates

This is the current rollout checklist. Earlier phase notes describe the state when those phases were written.

## 1. Contain known data and security risks

- The unsupported native health writer returns 503. Web logging uses a field-level update, and clearing tracked logs is transactional.
- Migration 0015 removes the retired quota writer and narrows age-eligibility checks to the caller.
- The manual Stripe cutover archives data outside the exposed schema, refuses unknown-mode accounts, preserves complimentary access, and leaves live records alone. Keep backups, set an archive retention period, and coordinate the key switch with an approved maintenance window. The script is never applied automatically.

## 2. Make account and billing journeys safe

- Onboarding requires age (16 to 90), height and weight before the user saves a plan. A maintenance floor prevents calorie deficits for users ages 16 and 17 and underweight profiles. Paid subscriptions and hosted AI features start at age 18.
- Require current agreements and a confirmed adult profile for paid checkout. Use a separate portal for existing subscribers to cancel or manage billing even during a catalog problem. Keep `ENABLE_LIVE_BILLING=false` until sign-off.
- Migration 0016 shares a per-customer billing lease across app instances. A failed email does not undo a completed admin disable. Destructive account deletion requires a recent sign-in.
- The agreement screen allows billing, export and account deletion without accepting updated documents. Verify the wording and health-data practices with the qualified reviewer for the launch jurisdictions.

## 3. Verify accessibility, AI safeguards, and operations

- Shared dialogs use native keyboard focus and return focus on close. Single-choice controls support arrow keys.
- Production pages use a per-response script nonce. Verify hydration, auth, and navigation against the optimized build.
- Migration 0017 adds a shared daily provider-call limit. Set `AI_PROVIDER_DAY_LIMIT` to the pilot budget, including media and retries. Set it to zero to pause AI without pausing manual logging. OpenAI's own project spend alerts should also be configured.
- Monitor `/api/health` for liveness and `/api/health/ready` for Supabase Auth and schema readiness. Validate alert delivery during a staging incident and perform a backup restore drill.

## 4. Require green release checks

Run `npm ci`, `npm audit --audit-level=high`, `npm run lint`, `npm run typecheck`, and `npm test`. Use current Chromium and WebKit binaries from Playwright. CI also starts local Supabase, runs `npm run test:db`, and builds and runs `npm run test:e2e:hosted` with external providers disabled. That suite creates a disposable local account.

Verified on the readiness branch with local Supabase: 252 unit tests, 40 database tests, 12 public browser/API tests, two local-demo browser tests, and all seven tests against the optimized hosted build. The hosted journey covers agreements, rejected incomplete checkout, onboarding, Free selection, keyboard controls, logging, export, and deletion. The dependency audit returned zero known advisories. Two read-only smoke checks also passed on the existing public deployment.

## 5. Stage, smoke-test, and decide

- Deploy to a staging environment after applying migrations 0015–0017 there. Confirm the correct project, canonical origin and credentials. Run the public smoke suite against staging, then cover email confirmation and recovery, Google sign-in, admin MFA and impersonation, and real AI text, photo and voice calls on dedicated test accounts.
- Run the entire **Stripe test-mode** lifecycle in staging, including price validation, purchase, cancel, upgrades, payment failure, refund and event replay. Decide grace periods, promos, disputes, taxes and refunds. Dry-run the sandbox cutover on a reviewed backup copy and check the archive permissions, complimentary accounts, and reconciliation.
- After the launch owner approves production changes, take a backup, apply the forward migrations before deploying the app, confirm readiness on the exact deployed commit, and verify liveness, sign-in and rollback. Keep live checkout off through the beta.
- Open live checkout only after the owner approves the cutover and the pilot demonstrates retention and acceptable high-usage AI costs. Record the release SHA, the tested payment and renewal cases, and where alerts go.
