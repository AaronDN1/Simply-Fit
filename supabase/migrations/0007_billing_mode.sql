-- Stripe test/live separation, webhook retry state, and a checkout claim lock.
-- Apply after 0006_open_signup.sql. Service role only. Do not run this against a
-- project that shares billing rows with the other Stripe mode.

alter table public.billing_accounts
  add column if not exists stripe_livemode boolean;

alter table public.stripe_events
  add column if not exists status text not null default 'completed',
  add column if not exists error text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'stripe_events_status_check') then
    alter table public.stripe_events
      add constraint stripe_events_status_check check (status in ('pending', 'completed'));
  end if;
end $$;

create table if not exists public.billing_checkout_claims (
  user_id uuid primary key references auth.users (id) on delete cascade,
  token uuid not null,
  claimed_at timestamptz not null default now()
);

alter table public.billing_checkout_claims enable row level security;
revoke all on table public.billing_checkout_claims from anon, authenticated;

-- Inserts a claim, or steals one older than two minutes. A fresh claim returns false.
create or replace function public.claim_billing_checkout(p_user uuid, p_token uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  got uuid;
begin
  insert into public.billing_checkout_claims (user_id, token, claimed_at)
  values (p_user, p_token, now())
  on conflict (user_id) do update
    set token = excluded.token, claimed_at = now()
    where public.billing_checkout_claims.claimed_at < now() - interval '2 minutes'
  returning token into got;
  return got = p_token;
end;
$$;

create or replace function public.release_billing_checkout(p_user uuid, p_token uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.billing_checkout_claims
  where user_id = p_user and token = p_token;
end;
$$;

revoke all on function public.claim_billing_checkout(uuid, uuid) from public, anon, authenticated;
revoke all on function public.release_billing_checkout(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_billing_checkout(uuid, uuid) to service_role;
grant execute on function public.release_billing_checkout(uuid, uuid) to service_role;
