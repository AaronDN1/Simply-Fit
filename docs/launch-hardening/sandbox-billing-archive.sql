-- Manual only. Run in the Supabase SQL editor after a backup, when switching production from test to live Stripe keys.
-- See phase-6-stripe-readiness.md. Do not add this file as an automatic migration.

begin;
lock table public.billing_accounts in share row exclusive mode;

do $$
begin
  if to_regclass('public.billing_accounts_sandbox_archive') is not null then
    raise exception 'A legacy public archive exists. Restrict access and review it before cutover.';
  end if;
  if exists (
    select 1 from public.billing_accounts
    where stripe_livemode is null
      and (stripe_customer_id is not null or stripe_subscription_id is not null or plan in ('paid', 'unlimited'))
  ) then
    raise exception 'Accounts with unknown Stripe mode need reconciliation before cutover.';
  end if;
end;
$$;

create schema if not exists simplyfit_private;
revoke all on schema simplyfit_private from public, anon, authenticated;
create table if not exists simplyfit_private.billing_accounts_sandbox_archive (
  user_id uuid primary key,
  archived_at timestamptz not null default now(),
  snapshot jsonb not null
);
alter table simplyfit_private.billing_accounts_sandbox_archive enable row level security;
revoke all on simplyfit_private.billing_accounts_sandbox_archive from public, anon, authenticated;

insert into simplyfit_private.billing_accounts_sandbox_archive (user_id, snapshot)
select b.user_id, to_jsonb(b)
from public.billing_accounts b where b.stripe_livemode = false
on conflict (user_id) do nothing;

update public.billing_accounts
set
  plan = case when plan = 'granted' then plan else 'free' end,
  stripe_customer_id = null,
  stripe_subscription_id = null,
  status = 'none',
  current_period_end = null,
  cancel_at_period_end = false,
  disputed = false,
  refunded = false,
  fraud_warning = false,
  updated_at = now(),
  stripe_livemode = null
where stripe_livemode = false;
commit;
