-- Historical counters stay available to staff, while the retired writer is removed.
drop function if exists public.consume_ai_quota(uuid, text, integer);

-- The RLS policies pass the caller's own ID. Do not expose another user's eligibility.
create or replace function public.profile_is_eligible(uid uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select (uid = auth.uid() or auth.role() = 'service_role') is true
    and exists (
      select 1 from public.profiles
      where id = uid and case
        when (intake ->> 'age') ~ '^[0-9]+(\.[0-9]+)?$'
        then (intake ->> 'age')::numeric between 16 and 90
        else false
      end
    );
$$;
revoke all on function public.profile_is_eligible(uuid) from public, anon;
grant execute on function public.profile_is_eligible(uuid) to authenticated, service_role;

create or replace function public.reject_ineligible_intake()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.intake is not distinct from old.intake then
    return new;
  end if;
  if new.intake is not null and (
    case when (new.intake ->> 'age') ~ '^[0-9]+(\.[0-9]+)?$'
      then (new.intake ->> 'age')::numeric between 16 and 90
      else false
    end
  ) is not true then
    raise exception 'Simply Fit is for ages 16 to 90.' using errcode = '23514';
  end if;
  return new;
end;
$$;

-- Omitted keys stay untouched. Explicit nulls still clear fields. Row locks from
-- ON CONFLICT make this safe when two devices edit different fields on one day.
create or replace function public.save_daily_patch(p_date date, p_patch jsonb)
returns void
language plpgsql security invoker set search_path = ''
as $$
declare changes public.daily_logs;
begin
  if auth.uid() is null then
    raise exception 'Sign in to log a day.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_patch) is distinct from 'object' then
    raise exception 'A daily patch must be an object.' using errcode = '22023';
  end if;
  if p_patch = '{}'::jsonb then return; end if;
  select * into changes from jsonb_populate_record(null::public.daily_logs, p_patch);
  insert into public.daily_logs as existing (
    user_id, date, steps, steps_source, sleep_hours, sleep_quality, weight_kg, weight_source, readiness
  ) values (
    auth.uid(), p_date, changes.steps, changes.steps_source, changes.sleep_hours,
    changes.sleep_quality, changes.weight_kg, changes.weight_source, changes.readiness
  )
  on conflict (user_id, date) do update set
    steps = case when p_patch ? 'steps' then excluded.steps else existing.steps end,
    steps_source = case when p_patch ? 'steps_source' then excluded.steps_source else existing.steps_source end,
    sleep_hours = case when p_patch ? 'sleep_hours' then excluded.sleep_hours else existing.sleep_hours end,
    sleep_quality = case when p_patch ? 'sleep_quality' then excluded.sleep_quality else existing.sleep_quality end,
    weight_kg = case when p_patch ? 'weight_kg' then excluded.weight_kg else existing.weight_kg end,
    weight_source = case when p_patch ? 'weight_source' then excluded.weight_source else existing.weight_source end,
    readiness = case when p_patch ? 'readiness' then excluded.readiness else existing.readiness end,
    updated_at = clock_timestamp();
end;
$$;
revoke all on function public.save_daily_patch(date, jsonb) from public, anon;
grant execute on function public.save_daily_patch(date, jsonb) to authenticated;

create or replace function public.clear_tracking_logs(p_user uuid)
returns void
language plpgsql security invoker set search_path = ''
as $$
begin
  if p_user is null or (auth.uid() = p_user or auth.role() = 'service_role') is not true then
    raise exception 'You can only clear your own logs.' using errcode = '42501';
  end if;
  delete from public.food_entries where user_id = p_user;
  delete from public.cardio_entries where user_id = p_user;
  delete from public.daily_logs where user_id = p_user;
  delete from public.workout_logs where user_id = p_user;
end;
$$;
revoke all on function public.clear_tracking_logs(uuid) from public, anon;
grant execute on function public.clear_tracking_logs(uuid) to authenticated, service_role;
