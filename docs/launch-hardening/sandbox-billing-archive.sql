-- Manual only. Run in the Supabase SQL editor after a backup, when switching production from test to live Stripe keys.
-- See phase-6-stripe-readiness.md. Do not add this file as an automatic migration.

create table if not exists public.billing_accounts_sandbox_archive as
select now() as archived_at, b.*
from public.billing_accounts b
where false;

insert into public.billing_accounts_sandbox_archive
select now(), b.*
from public.billing_accounts b
where b.stripe_livemode = false;

update public.billing_accounts
set
  plan = case when plan = 'granted' then plan else 'none' end,
  customer_id = null,
  subscription_id = null,
  status = 'none',
  current_period_end = null,
  cancel_at_period_end = false,
  disputed = false,
  refunded = false,
  fraud_warning = false,
  stripe_livemode = null
where stripe_livemode = false
  and plan <> 'granted';