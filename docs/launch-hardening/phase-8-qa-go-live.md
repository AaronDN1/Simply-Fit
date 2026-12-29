# Release plan and go-live gates

This is the current rollout checklist. Earlier phase notes describe the state when those phases were written.

## 1. Contain known data and security risks

- The unsupported native health writer returns 503. Web logging uses a field-level update, and clearing tracked logs is transactional.
- Migration 0020 keeps profile email synchronized with Auth and rejects suspended access and changes of log ownership. Test a pre-existing session, pending checkout and subsequent reactivation. Verify a disabled user cannot read protected history.
- Migration 0015 removes the retired quota writer and narrows age-eligibility checks to the caller.
- The manual Stripe cutover archives data outside the exposed schema, refuses unknown-mode accounts, preserves complimentary access, and leaves live records alone. Keep backups, set an archive retention period, and coordinate the key switch with an approved maintenance window. The script is never applied automatically.

## 2. Make account and billing journeys safe

- Onboarding requires age (16 to 90), height and weight before the user saves a plan. A maintenance floor prevents calorie deficits for users ages 16 and 17 and underweight profiles. Paid subscriptions and hosted AI features start at age 18.
- Require current agreements and a confirmed adult profile for paid checkout. Use a separate portal for existing subscribers to cancel or manage billing even during a catalog problem. Keep `ENABLE_LIVE_BILLING=false` until sign-off.
- Migration 0016 shares a per-customer billing lease across app instances. A failed email does not undo a completed admin disable. Destructive account deletion requires a recent sign-in.
- The agreement screen allows billing, export and account deletion without accepting updated documents. Verify the wording and health-data practices with the qualified reviewer for the launch jurisdictions.
- Migration 0018 stores the account deletion checkpoint. Settings shows pending deletion after a failure and lets the user resume after signing in again. Check alerts for `account deletion` errors and follow up through support. If billing is closed, the remaining step is deleting the Auth user and its cascading account rows. Downloads stream in 500-row pages. Verify a large export with the hosting provider's timeout and payload settings. Keep the support path staffed for interrupted downloads.

## 3. Verify accessibility, AI safeguards, and operations

- Shared dialogs use native keyboard focus and return focus on close. Single-choice controls support arrow keys.
- Production pages use a per-response script nonce. Verify hydration, auth, and navigation against the optimized build.
- Migrations 0017 and 0019 enforce project-wide daily calls and per-account monthly provider capacity together. Every provider attempt reserves capacity, including transcription and the nutrition repair. Plan cards show monthly unit allowances alongside daily limits. Check the advertised costs against the provider reservations. Monitor actual spend in a dedicated OpenAI project and configure vendor alerts. Set `AI_PROVIDER_DAY_LIMIT=0` to pause AI without affecting manual logging.
- Monitor public `/api/health` for liveness. Send `Authorization: Bearer <READINESS_TOKEN>` to `/api/health/ready` for the private Supabase Auth and schema probe. A missing or incorrect token returns 404. Configure at least one error alert destination, validate delivery during a staging incident, and perform a backup restore drill.

## 4. Require green release checks

Run `npm ci`, `npm audit --audit-level=high`, `npm run lint`, `npm run typecheck`, and `npm test`. Use current Chromium and WebKit binaries from Playwright. CI also starts local Supabase, runs `npm run test:db`, and builds and runs `npm run test:e2e:hosted` with external providers disabled. Run once per engine, with E2E_WEBKIT=1 for the second run. Each run creates a disposable local account.

The hosted journey covers agreements, rejected incomplete checkout, onboarding, Free selection, keyboard controls, logging, export, and deletion. Record fresh results on the release candidate, with its Git SHA and migration state.

## 5. Stage, smoke-test, and decide

- Deploy to an isolated staging environment after applying all outstanding migrations through 0020. Confirm the correct project, canonical HTTPS origin and credentials. Run the public smoke suite against staging, then cover email confirmation and recovery, Google sign-in, admin MFA and impersonation, and real AI text, photo and voice calls on dedicated test accounts.
- Run the entire **Stripe test-mode** lifecycle in staging, including price validation, purchase, cancel, upgrades, payment failure, refund and event replay. Decide grace periods, promos, disputes, taxes and refunds. Dry-run the sandbox cutover on a reviewed backup copy and check the archive permissions, complimentary accounts, and reconciliation.
- Identify the legal operator, its home jurisdiction, contact address, and countries supported at launch. Set the public values in `LEGAL_OPERATOR_NAME`, `LEGAL_OPERATOR_LOCATION`, and `LEGAL_OPERATOR_ADDRESS` for live checkout. Review privacy disclosures and rights, any separate health-data consent requirements, regional subscriptions and cancellation rights, and tax registration/collection. Broad Terms acceptance alone does not count where separate consent is required. Hosted AI is enabled by default on a configured setup. Set `ENABLE_HOSTED_AI=false` to pause it. For independent key rotation, set a dedicated `AI_STATE_SECRET` of at least 32 random characters.
- After the launch owner approves production changes, take a backup, apply the forward migrations before deploying the app, confirm readiness on the exact deployed commit, and verify liveness, sign-in and rollback. Keep live checkout off through the beta.
- Open live checkout only after the owner approves the cutover. Live checkout requires an HTTPS site origin, public legal operator details, and enabled hosted AI. Record the release SHA, the tested payment and renewal cases, and where alerts go. Keep the billing portal available for existing subscribers during a checkout or AI pause.
