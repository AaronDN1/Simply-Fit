-- Phase 3: give usage back when the AI provider fails after the counters were spent.
-- Apply after 0010_consent_history.sql. Refunds never take a counter below zero, and an unknown bucket is ignored.

create or replace function public.refund_plan_usage(p_user uuid, p_items jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  item jsonb;
  amount integer;
begin
  if p_user is null or p_items is null or jsonb_typeof(p_items) <> 'array' then
    return;
  end if;

  for item in select * from jsonb_array_elements(p_items)
  loop
    amount := least(greatest(coalesce((item->>'amount')::integer, 0), 0), 20);
    if amount = 0 then
      continue;
    end if;
    update public.ai_usage
       set hits = greatest(0, hits - amount)
     where user_id = p_user
       and bucket = item->>'bucket'
       and period_key = item->>'period';
  end loop;
end;
$$;

revoke all on function public.refund_plan_usage(uuid, jsonb) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.refund_plan_usage(uuid, jsonb) to service_role;
  end if;
end
$$;
