-- Phase 1 data integrity: refuse values that are not real measurements.
--
-- Before this migration the database accepted NaN, Infinity, and negative macros, a negative body weight,
-- negative steps, more than 24 hours of sleep, and a stored plan with negative targets. The app validates
-- these, but a direct API call skips the app.
--
-- Every constraint is NOT VALID: it is enforced for every new insert and update, and it does not scan or
-- reject rows that already exist. Run the VALIDATE statements at the bottom once the data is known clean.
-- In Postgres a NaN sorts above every number, so "between 0 and N" rejects NaN and Infinity as well.

-- Food entries
alter table public.food_entries
  add constraint food_entries_calories_range check (calories between 0 and 100000) not valid,
  add constraint food_entries_protein_range check (protein_g between 0 and 10000) not valid,
  add constraint food_entries_carbs_range check (carbs_g between 0 and 10000) not valid,
  add constraint food_entries_fat_range check (fat_g between 0 and 10000) not valid;

-- Cardio entries (minutes > 0 already exists)
alter table public.cardio_entries
  add constraint cardio_entries_minutes_range check (minutes <= 1440) not valid;

-- Daily logs
alter table public.daily_logs
  add constraint daily_logs_weight_range check (weight_kg is null or weight_kg between 20 and 700) not valid,
  add constraint daily_logs_steps_range check (steps is null or steps between 0 and 200000) not valid,
  add constraint daily_logs_sleep_range check (sleep_hours is null or sleep_hours between 0 and 24) not valid;

-- Stored plan: a number that is present must be a real, non-negative number.
create or replace function public.plan_number_ok(doc jsonb, key text, lo numeric, hi numeric)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when doc -> key is null then true
    when jsonb_typeof(doc -> key) = 'number' then (doc ->> key)::numeric between lo and hi
    else false
  end
$$;

alter table public.profiles
  add constraint profiles_plan_numbers check (
    plan is null
    or jsonb_typeof(plan) <> 'object'
    or (
      public.plan_number_ok(plan, 'calorieTarget', 0, 20000)
      and public.plan_number_ok(plan, 'proteinG', 0, 2000)
      and public.plan_number_ok(plan, 'carbsG', 0, 3000)
      and public.plan_number_ok(plan, 'fatG', 0, 1000)
      and public.plan_number_ok(plan, 'maintenanceCalories', 0, 20000)
    )
  ) not valid;

-- Validate once existing data is confirmed clean (read-only check first):
--   alter table public.food_entries validate constraint food_entries_calories_range;
--   ... and so on for each constraint above.
