# Phase 2: consent re-prompt fix and AI-first

Status: built and verified locally (Dec 4, 2026). Not committed. Migration 0010 is **not** applied to production.

## 1. The re-prompt bug

**Current behavior.** People are shown "Before you continue" repeatedly.

**Causes found in the code (three, in order of impact):**

1. `LEGAL_VERSION` was bumped four times in 18 days, twice in one day. Acceptance was one row per user holding
   one combined version, so every bump re-prompted every user for both documents.
2. Email-confirmation signups lost their acceptance. It was kept in the signup tab's `sessionStorage`, and the
   confirmation link opens a new tab, so the new tab found nothing and prompted.
3. The browser compared the saved version against the version compiled into its own bundle. A tab left open
   across a deploy compared against stale code and prompted until reloaded.

**Fix.**

- `consent_history` (migration 0010): append-only, one row per document and version accepted, with a source
  (`gate`, `signup`, `oauth`, `backfill`). Terms and Privacy have separate versions, so changing one asks for
  only that one.
- The server decides what is required (`GET /api/legal/required`). The app shows the loading splash until it
  has the answer; it never prompts while the answer is unknown.
- Signup acceptance is carried by the server-validated route instead of `sessionStorage`: email signups put it
  in the account's signup metadata, Google signups use a one-hour cookie. On first load the app asks the server
  to honor it. It is honored only if it names the currently required versions and is under 7 days old. A stale
  one is ignored and the person sees the screen.
- `sessionStorage` is no longer used for consent.
- The AI route (`resolveCloudAi`) checks the same status, so the app and the server cannot disagree.

**Why this shape.** The root cause was structural (one combined version, client-side comparison), not a
one-off. Per-document history also gives an audit trail of what each person agreed to and when, which the old
overwritten row could not.

**Trade-offs.** One more table and one extra request on first load for people who still need a check. The
backfill treats every existing acceptance as covering both Terms and Privacy at the version stored, which is
what those people actually saw.

**Account deletion.** The append-only trigger blocks every update and delete, including from the service role,
except the cascade when the account itself is deleted, so the right to erasure still works. This is tested.

## 2. AI-first

**Current behavior.** Settings had "Use cloud AI for meals and workouts". Off sent requests to the built-in
rule-based estimator. Production: 0 of 7 accounts had it off.

**Change.** The switch is gone. Signed-in users always use the AI. The rule-based estimator remains only in the
browser demo (no hosted account). The "Turn on cloud AI in Settings" toasts are replaced. Settings, the meal
chat and the workout editor now show one notice that input is sent to OpenAI. The stored
`settings.privacy.aiUsesHistory` key is left in place and ignored, so no profile rows were rewritten.

**Affected files.** `settings/page.tsx`, `nutrition-chat.tsx`, `split-editor.tsx`, `lib/ai/server.ts`,
`lib/supabase/server.ts`, `lib/types.ts`, `lib/data/seed.ts`, `lib/legal.ts`, `app-gate.tsx`.

## 3. Files

New: `supabase/migrations/0010_consent_history.sql`, `src/app/api/legal/required/route.ts`,
`src/lib/legal-client.ts`, `tests/legal.test.ts`, `docs/launch-hardening/legal-drafts.md`.
Changed: `legal.ts`, `authority.ts`, `billing-store.ts`, `api/account/consent/route.ts`, `api/account/export`,
`admin-server.ts`, `data/rows.ts`, `data/supabase.ts`, `auth.ts`, `auth-form.tsx`, `app-gate.tsx`, plus the AI
files above. The data export now includes `consentHistory`.

## 4. Verification

- `tsc`, `eslint` (0 errors), `npm test` (86 passed), `npm run test:db` (26 passed, including consent
  history reads, forged writes, append-only for the service role, erasure by cascade, check constraints), and
  `next build` all pass.
- Browser on local Supabase: email signup lands in onboarding with no agreement screen and records `signup`
  rows for both documents; a user with no acceptance sees the screen, accepts, and a fresh page load goes
  straight to the app.
- Not exercised end to end: the Google cookie path (needs a real Google client) and a real confirmation
  email link. Both go through the same server check, which is unit-tested (`readPendingLegal`).

## 5. Manual configuration and open items

- **Do not deploy this working tree before the launch legal bump.** The live legal pages still describe the
  switch. Apply migration 0010 to production **before** the deploy; the app reads `consent_history` on load.
- Migrations 0009 and 0010 need your approval before they touch production.
- Decisions for you (see `legal-drafts.md`): whether to add the separate AI and health-data consent step
  (a new mandatory step; the data model is ready and dormant), and the final legal wording.
- Legal text needs attorney review before it ships.
