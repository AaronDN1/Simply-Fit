-- A project-wide fuse across accounts and server instances. Every provider attempt
-- counts, because a failed response or retry can still incur a charge.
create table if not exists public.ai_provider_days (
  day date primary key,
  calls integer not null check (calls > 0)
);
alter table public.ai_provider_days enable row level security;
revoke all on table public.ai_provider_days from public, anon, authenticated;

create or replace function public.reserve_ai_provider_call(p_limit integer)
returns boolean
language sql security invoker set search_path = ''
as $$
  with reservation as (
    insert into public.ai_provider_days as meter (day, calls)
    select (clock_timestamp() at time zone 'UTC')::date, 1 where p_limit > 0
    on conflict (day) do update set calls = meter.calls + 1 where meter.calls < p_limit
    returning 1
  )
  select exists (select 1 from reservation);
$$;
revoke all on function public.reserve_ai_provider_call(integer) from public, anon, authenticated;
grant execute on function public.reserve_ai_provider_call(integer) to service_role;
