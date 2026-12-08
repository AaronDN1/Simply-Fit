-- Phase 5: admin audit reliability. An admin action writes a 'pending' row first, then is marked 'completed' or
-- 'failed'. Before this, the row was written after the action, so a failed write left a change with no record.
-- A row still 'pending' long after the action means the outcome is unknown and should be reviewed.
-- Existing rows were written after their action, so they are backfilled as 'completed'.
-- Apply after 0012_fix_consume_usage.sql.

alter table public.admin_audit_log
  add column if not exists status text not null default 'completed'
    check (status in ('pending', 'completed', 'failed')),
  add column if not exists outcome_error text,
  add column if not exists finished_at timestamptz;

create index if not exists admin_audit_log_pending
  on public.admin_audit_log (created_at)
  where status = 'pending';
