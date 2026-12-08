# Phase 5: Security, admin, and data

Status: complete for the approved scope (Dec 7). Production migrations 0001–0014 are applied. Owner steps for admin (`ADMIN_EMAILS` + `app_metadata.role`) must stay configured in Vercel and Supabase. Health-sync status table (canvas item) was deferred. Nonce CSP stays deferred: production still uses `unsafe-inline` for scripts and styles because a strict nonce policy needs a broader Next.js rendering pass without breaking Turbopack builds.

## Done

### 1. Admin audit is reliable (`src/lib/admin-audit.ts`, migration `0013_audit_status.sql`)

- Before: the admin action ran first and the audit row was written afterwards. If the audit write failed, the action still happened with no record.
- Now: a `pending` audit row is written first. If that write fails, the action does not run and the admin gets "Couldn't record this admin action, so nothing was changed." After the action, the row becomes `completed`, or `failed` with a short error message.
- Migration 0013 adds `status`, `outcome_error`, `finished_at`, and a partial index on pending rows. Existing rows default to `completed`.
- **Applied to production on Dec 5 (approved).**
- Tests: `tests/admin-audit.test.ts`, `tests/admin-act-route.test.ts`, and two database tests.

### 2. Admin payloads are checked before any write (`src/lib/admin-payloads.ts`)

- `/api/admin/act` validates each operation's payload with zod before writing. Ranges match the database checks in migration 0009.
- The admin client's payload shapes (`src/lib/data/admin-remote.ts`) match these schemas.
- Tests: `tests/admin-payloads.test.ts`.

### 3. Cross-site write protection (`src/lib/origin.ts`)

- A write that carries a cookie and has no `Origin` header, or an `Origin` that is not this site, is refused with 403 "Request blocked."
- Applied to: the admin gate, `ai/coach`, `ai/nutrition`, `account/consent`, `account/delete`, `billing/checkout`, `billing/portal`, `billing/choose`, `billing/claim`, `health/ingest`.
- Requests with a Bearer token are not affected. The app's normal calls send one, and browsers always send `Origin` on same-origin POSTs.
- Behavior change: a cookie-only, non-browser client that sends no `Origin` header is now refused on these routes. The app has no such clients.
- Tests: `tests/origin.test.ts`.

### 4. Admin allowlist moved to the server (approved)

- Before: `ADMIN_EMAILS` was in `src/lib/admin.ts`, so every browser received the admin email.
- Now an admin needs **both**:
  - `app_metadata.role === "admin"`, which only the service key can set, and
  - the email listed in the server-only environment variable `ADMIN_EMAILS` (comma-separated).
- The browser checks only the role flag, and only to decide what to show. Every admin request is checked on the server (`src/lib/admin-allowlist.ts`, `requireAdmin`). If `ADMIN_EMAILS` is empty or unset, nobody is an admin.
- The admin list gets a `protectedAccount` flag from the server, so the page no longer needs the email list.
- Demo (local) accounts are never admins now. Hosted admin already needed Supabase.
- Tests: `tests/admin-gate.test.ts`.

### 5. Missing production settings fail at startup (approved)

- `src/lib/supabase/config.ts`: when `NODE_ENV` is production and the Supabase URL or anon key is missing, the app throws with a clear message. It no longer falls back to demo mode.
- Development and tests still run in demo mode.
- Test: `tests/supabase-config.test.ts`.

### 6. Weight conflicts: manual entries are never overwritten by an import (approved, option A)

- **Where weights come from is now recorded.** Migration `0014_weight_source.sql` adds `daily_logs.weight_source` (`manual`, `apple_health`, or `health_connect`). It is nullable and additive.
- **Manual entries** (the quick-log, and admin edits) are recorded as `manual`.
- **Device imports** (the settings sync and `/api/health/ingest`) record their platform.
- **The rule** (`src/lib/weight-source.ts`, `dailyWeightPatch` and `importMayReplaceWeight`): an import may replace a weight only when the stored weight came from a health app. A stored weight with no source counts as manual, so older data is protected. Imports can still update each other.
- The import route (`src/app/api/health/ingest/route.ts`) reads the existing weights first and leaves protected days alone. Steps and sleep still update on those days.
- The client store (`saveDaily`) applies the same rule, so the device sync in settings cannot replace a manual weight either.
- **Known narrow window:** the route reads, then writes. A manual edit saved in the instant between the two could be replaced. The window is a fraction of a second. Closing it fully would need a database function.
- Tests: `tests/weight-source.test.ts` (rule), `tests/health-ingest.test.ts` (route), and two database tests in `tests/db/permissions.test.ts` (unknown source refused; a later save that leaves the source out keeps it).
- **Applied to production on Dec 5 (approved).**

### 7. Account deletion covers all user data (checked, no change needed)

- Every table holding user data references `auth.users` with `on delete cascade`.
- The admin audit log keeps `target_user_id` with no foreign key, on purpose, so the admin record survives a deletion.

### 8. Account export (checked; one gap noted)

- The export includes profile, billing summary, consent and consent history, food, cardio, daily logs, and workouts.
- Not included: AI usage counters (`ai_usage`). These are counts, not content. Say if you want them included.

### Test fix (no change to what is tested)

- `tests/audit/nutrition-audit.test.ts`: the grid tests generate tens of thousands of plans and exceeded the 5 s default under parallel load. The file now sets a 120 s timeout.

### Verification (Dec 5, after the changes above)

- `npx tsc --noEmit`: clean.
- `npm run lint`: 0 errors, 2 pre-existing warnings.
- `npm test`: 243 passed, 36 skipped (database and real-AI tests need their environments).
- `npm run test:db` on the local stack after `db reset` (migrations 0001–0014): 34 passed, 2 expected failures.
- `npm run build`: compiled; all admin and guarded routes present.

## Needs you before production

1. **Deploy the code.** Migration 0014 is already in production, so the new code can go out. Production migrations are now 0001–0014.
2. **Set the hosting environment variable** `ADMIN_EMAILS` to your admin email (for example `adnathans@gmail.com`), in the same place as the other production variables. Add it to `.env.local` too if you want to test admin locally. I could not do this: reading your environment files was blocked.
3. **Give your account the admin role.** In the Supabase production SQL editor, run:

   ```sql
   update auth.users
   set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"role": "admin"}'::jsonb
   where email = 'adnathans@gmail.com';
   ```

   Then sign out and back in, so the new role is in your session.

Until steps 2 and 3 are done, the admin area refuses you. That is the safe default.

## RLS review (Dec 7)

- Extended `tests/db/permissions.test.ts` with cross-account checks for `daily_logs`, `workout_logs`, `ai_usage`, and `stripe_events` (plus existing profile, food, billing, and consent coverage).
- Run with `npm run test:db` while local Supabase is up.

## Deferred

- Health-sync status in its own table (settings race).
- Nonce-based CSP (see status above).

## Production state

- Migrations 0013 and 0014 applied to production (approved, Dec 5).
- No other production configuration changed.
