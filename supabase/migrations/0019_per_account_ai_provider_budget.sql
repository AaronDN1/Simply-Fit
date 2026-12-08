-- A provider call must fit both budgets. Neither counter is charged if the
-- other has reached capacity. A successful reservation is never refunded.
create function public.reserve_ai_provider_for_user(
  p_user uuid, p_period text, p_units integer, p_monthly_limit integer, p_daily_limit integer
)
returns text
language plpgsql security invoker set search_path = ''
as $$
begin
  if p_daily_limit is null or p_daily_limit <= 0 then
    return 'daily_limit';
  end if;
  if not public.consume_plan_usage(p_user, jsonb_build_array(jsonb_build_object(
    'bucket', 'provider_units', 'period', p_period, 'amount', p_units, 'limit', p_monthly_limit
  ))) then
    return 'monthly_limit';
  end if;
  if not public.reserve_ai_provider_call(p_daily_limit) then
    raise sqlstate 'P5401';
  end if;
  return 'reserved';
exception
  when sqlstate 'P5401' then return 'daily_limit';
end;
$$;
revoke all on function public.reserve_ai_provider_for_user(uuid, text, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.reserve_ai_provider_for_user(uuid, text, integer, integer, integer) to service_role;
