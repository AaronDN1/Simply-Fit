-- Phase 3: fix consume_plan_usage, which failed on every non-empty request.
-- The PL/pgSQL variables `bucket` and `period_key` share names with the ai_usage columns used in the
-- ON CONFLICT clause, so Postgres raised "column reference \"bucket\" is ambiguous" (42702). That error is
-- not a usage-cap error, so the function's handler did not catch it and every metered AI call failed.
-- This migration re-creates the same function with unambiguous variable names. Behaviour is otherwise unchanged:
-- all-or-nothing consumption, false when a cap would be exceeded, and no change for zero-amount items.
-- Apply after 0011_usage_refund.sql.

create or replace function public.consume_plan_usage(p_user uuid, p_items jsonb)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  raw text;
  item jsonb;
  v_bucket text;
  v_period text;
  v_amount integer;
  v_limit integer;
  v_hits integer;
begin
  if p_user is null or p_items is null or jsonb_typeof(p_items) <> 'array' then
    return false;
  end if;

  for raw in select jsonb_array_elements(p_items) #>> '{}'
  loop
    item := raw::jsonb;
    v_bucket := item->>'bucket';
    v_period := item->>'period';
    v_amount := coalesce((item->>'amount')::integer, 0);
    v_limit := coalesce((item->>'limit')::integer, 0);
    if v_bucket is null or v_period is null or v_amount < 0 or v_limit < 0 or v_amount > 20 or v_amount > v_limit then
      raise exception 'usage cap';
    end if;
    if v_amount = 0 then
      continue;
    end if;

    v_hits := null;
    insert into public.ai_usage as u (user_id, bucket, period_key, hits)
    values (p_user, v_bucket, v_period, v_amount)
    on conflict (user_id, bucket, period_key) do update
      set hits = u.hits + excluded.hits
      where u.hits + excluded.hits <= v_limit
    returning u.hits into v_hits;

    if v_hits is null then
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
