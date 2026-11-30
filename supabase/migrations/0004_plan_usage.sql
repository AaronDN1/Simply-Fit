-- Per-plan AI counters, a Stripe event ledger, and a saved-meal cap.
-- Apply after 0003_billing_authority.sql.

create table if not exists public.ai_usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  bucket text not null,
  period_key text not null,
  hits integer not null check (hits >= 0),
  primary key (user_id, bucket, period_key)
);

alter table public.ai_usage enable row level security;
revoke all on table public.ai_usage from anon, authenticated;

create table if not exists public.stripe_events (
  id text primary key,
  type text not null,
  received_at timestamptz not null default now()
);

alter table public.stripe_events enable row level security;
revoke all on table public.stripe_events from anon, authenticated;

-- Consumes every item, or none of them. A cap returns false and rolls the increments back.
create or replace function public.consume_plan_usage(p_user uuid, p_items jsonb)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  raw text;
  item jsonb;
  bucket text;
  period_key text;
  amount integer;
  lim integer;
  new_hits integer;
begin
  if p_user is null or p_items is null or jsonb_typeof(p_items) <> 'array' then
    return false;
  end if;

  for raw in select jsonb_array_elements(p_items) #>> '{}'
  loop
    item := raw::jsonb;
    bucket := item->>'bucket';
    period_key := item->>'period';
    amount := coalesce((item->>'amount')::integer, 0);
    lim := coalesce((item->>'limit')::integer, 0);
    if bucket is null or period_key is null or amount < 0 or lim < 0 or amount > 20 or amount > lim then
      raise exception 'usage cap';
    end if;
    if amount = 0 then
      continue;
    end if;

    new_hits := null;
    insert into public.ai_usage (user_id, bucket, period_key, hits)
    values (p_user, bucket, period_key, amount)
    on conflict (user_id, bucket, period_key) do update
      set hits = public.ai_usage.hits + excluded.hits
      where public.ai_usage.hits + excluded.hits <= lim
    returning hits into new_hits;

    if new_hits is null then
      raise exception 'usage cap';
    end if;
  end loop;

  return true;
exception
  when raise_exception then
    return false;
end;
$$;

revoke all on function public.consume_plan_usage(uuid, jsonb) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.consume_plan_usage(uuid, jsonb) to service_role;
  end if;
end
$$;

create or replace function public.enforce_saved_meal_cap()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  plan text;
  cap integer;
  new_len integer;
  old_len integer;
begin
  new_len := case
    when jsonb_typeof(new.settings -> 'savedMeals') = 'array' then jsonb_array_length(new.settings -> 'savedMeals')
    else 0
  end;
  old_len := case
    when tg_op = 'UPDATE' and jsonb_typeof(old.settings -> 'savedMeals') = 'array' then jsonb_array_length(old.settings -> 'savedMeals')
    else 0
  end;
  if new_len <= old_len then
    return new;
  end if;

  select b.plan into plan from public.billing_accounts b where b.user_id = new.id;
  cap := case
    when plan in ('unlimited', 'granted') then 2000
    when plan = 'paid' then 200
    else 10
  end;
  if new_len > cap then
    raise exception 'This plan saves up to % meals.', cap
      using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_saved_meal_cap() from public, anon;
grant execute on function public.enforce_saved_meal_cap() to authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.enforce_saved_meal_cap() to service_role;
  end if;
end
$$;

drop trigger if exists profiles_saved_meal_cap on public.profiles;
create trigger profiles_saved_meal_cap
  before insert or update on public.profiles
  for each row execute function public.enforce_saved_meal_cap();
