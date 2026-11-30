-- Plans, Stripe ownership, account bans, and legal acceptance live here.
-- Authenticated users can read their own rows. They cannot insert, update, or delete them.
-- Apply this in the Supabase project before public signups or live payments.

create table if not exists public.billing_accounts (
  user_id uuid primary key references auth.users (id) on delete cascade,
  plan text not null default 'none' check (plan in ('none', 'free', 'paid', 'unlimited', 'granted')),
  disabled_at timestamptz,
  stripe_customer_id text,
  stripe_subscription_id text,
  status text not null default 'none' check (status in ('none', 'active', 'trialing', 'past_due', 'canceled', 'unpaid', 'incomplete')),
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  disputed boolean not null default false,
  refunded boolean not null default false,
  fraud_warning boolean not null default false,
  updated_at timestamptz not null default now()
);

create unique index if not exists billing_accounts_stripe_customer_id_key
  on public.billing_accounts (stripe_customer_id)
  where stripe_customer_id is not null;

create table if not exists public.account_consents (
  user_id uuid primary key references auth.users (id) on delete cascade,
  accepted_at timestamptz not null,
  version text not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.admin_audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null,
  actor_email text,
  action text not null,
  target_user_id uuid,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists admin_audit_log_created_at on public.admin_audit_log (created_at desc);

alter table public.billing_accounts enable row level security;
alter table public.account_consents enable row level security;
alter table public.admin_audit_log enable row level security;

revoke all on table public.billing_accounts from anon, authenticated;
revoke all on table public.account_consents from anon, authenticated;
revoke all on table public.admin_audit_log from anon, authenticated;
grant select on table public.billing_accounts to authenticated;
grant select on table public.account_consents to authenticated;

drop policy if exists "read own billing" on public.billing_accounts;
create policy "read own billing" on public.billing_accounts
  for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "read own consent" on public.account_consents;
create policy "read own consent" on public.account_consents
  for select to authenticated
  using (auth.uid() = user_id);

-- Copy the old JSON once. Duplicate Stripe customer ids keep the earliest profile; the other row keeps the plan with a null customer id.
insert into public.billing_accounts (
  user_id,
  plan,
  disabled_at,
  stripe_customer_id,
  stripe_subscription_id,
  status,
  current_period_end,
  cancel_at_period_end,
  disputed,
  refunded,
  fraud_warning
)
select
  p.id,
  case
    when coalesce(p.settings -> 'access' ->> 'plan', 'none') in ('none', 'free', 'paid', 'unlimited', 'granted')
      then coalesce(p.settings -> 'access' ->> 'plan', 'none')
    else 'none'
  end,
  case
    when coalesce(p.settings -> 'access' ->> 'disabledAt', '') ~ '^\d{4}-\d{2}-\d{2}'
      then (p.settings -> 'access' ->> 'disabledAt')::timestamptz
    else null
  end,
  case
    when nullif(p.settings -> 'billing' ->> 'customerId', '') is null then null
    when exists (
      select 1
      from public.profiles earlier
      where nullif(earlier.settings -> 'billing' ->> 'customerId', '') = nullif(p.settings -> 'billing' ->> 'customerId', '')
        and earlier.id <> p.id
        and (earlier.created_at, earlier.id) < (p.created_at, p.id)
    ) then null
    else nullif(p.settings -> 'billing' ->> 'customerId', '')
  end,
  nullif(p.settings -> 'billing' ->> 'subscriptionId', ''),
  case
    when coalesce(p.settings -> 'billing' ->> 'status', 'none') in ('none', 'active', 'trialing', 'past_due', 'canceled', 'unpaid', 'incomplete')
      then coalesce(p.settings -> 'billing' ->> 'status', 'none')
    else 'none'
  end,
  case
    when coalesce(p.settings -> 'billing' ->> 'currentPeriodEnd', '') ~ '^\d{4}-\d{2}-\d{2}'
      then (p.settings -> 'billing' ->> 'currentPeriodEnd')::timestamptz
    else null
  end,
  coalesce(p.settings -> 'billing' ->> 'cancelAtPeriodEnd', '') in ('true', 't'),
  coalesce(p.settings -> 'billing' ->> 'disputed', '') in ('true', 't'),
  coalesce(p.settings -> 'billing' ->> 'refunded', '') in ('true', 't'),
  coalesce(p.settings -> 'billing' ->> 'fraudWarning', '') in ('true', 't')
from public.profiles p
on conflict (user_id) do nothing;

insert into public.account_consents (user_id, accepted_at, version)
select
  p.id,
  (p.settings -> 'legal' ->> 'acceptedAt')::timestamptz,
  p.settings -> 'legal' ->> 'version'
from public.profiles p
where coalesce(p.settings -> 'legal' ->> 'acceptedAt', '') ~ '^\d{4}-\d{2}-\d{2}'
  and coalesce(p.settings -> 'legal' ->> 'version', '') <> ''
on conflict (user_id) do nothing;

create or replace function public.request_role()
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  claims text;
begin
  if nullif(current_setting('request.jwt.claim.role', true), '') is not null then
    return current_setting('request.jwt.claim.role', true);
  end if;
  claims := nullif(current_setting('request.jwt.claims', true), '');
  if claims is null then
    return null;
  end if;
  return claims::jsonb ->> 'role';
exception when others then
  return null;
end;
$$;

revoke all on function public.request_role() from public, anon, authenticated;

-- Profile settings no longer grant a plan, a Stripe customer, or legal acceptance.
-- Email on a signed-in user's row stays the address from auth, so it cannot be pointed at someone else's Stripe customer.
create or replace function public.protect_profile_authority()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  role_name text := public.request_role();
begin
  new.settings := coalesce(new.settings, '{}'::jsonb) - 'access' - 'billing' - 'legal';
  if coalesce(role_name, '') is distinct from 'service_role' then
    if tg_op = 'UPDATE' then
      new.email := old.email;
    elsif tg_op = 'INSERT' then
      select u.email into new.email from auth.users u where u.id = new.id;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.protect_profile_authority() from public, anon;
grant execute on function public.protect_profile_authority() to authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.protect_profile_authority() to service_role;
  end if;
end
$$;

drop trigger if exists profiles_protect_authority on public.profiles;
create trigger profiles_protect_authority
  before insert or update on public.profiles
  for each row execute function public.protect_profile_authority();

update public.profiles
set settings = coalesce(settings, '{}'::jsonb) - 'access' - 'billing' - 'legal'
where settings ?| array['access', 'billing', 'legal'];

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', '')
  )
  on conflict (id) do nothing;

  insert into public.billing_accounts (user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  return new;
end;
$$;

