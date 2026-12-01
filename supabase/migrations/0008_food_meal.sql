-- One meal is one transaction. A retry with the same ids updates those rows.
-- Apply after 0007_billing_mode.sql.

create or replace function public.save_food_meal(p_user uuid, p_rows jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  item jsonb;
  meal text;
  item_id uuid;
  n integer;
begin
  if p_user is null or p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'A meal needs its items';
  end if;
  if auth.uid() is not null and auth.uid() is distinct from p_user then
    raise exception 'Not allowed';
  end if;
  n := jsonb_array_length(p_rows);
  if n < 1 or n > 40 then
    raise exception 'A meal needs between 1 and 40 items';
  end if;

  for item in select value from jsonb_array_elements(p_rows)
  loop
    meal := item->>'meal';
    item_id := (item->>'id')::uuid;
    if meal not in ('breakfast', 'lunch', 'dinner', 'snack') then
      raise exception 'Unknown meal';
    end if;
    if coalesce(item->>'name', '') = '' then
      raise exception 'A meal item needs a name';
    end if;
    if (item->>'calories')::integer < 0 then
      raise exception 'Calories cannot be negative';
    end if;
    if exists (select 1 from public.food_entries where id = item_id and user_id <> p_user) then
      raise exception 'That meal item belongs to another account';
    end if;
    insert into public.food_entries (
      id, user_id, date, meal, name, quantity, calories, protein_g, carbs_g, fat_g, source, created_at
    )
    values (
      item_id,
      p_user,
      (item->>'date')::date,
      meal,
      item->>'name',
      coalesce(item->>'quantity', ''),
      (item->>'calories')::integer,
      coalesce((item->>'protein_g')::double precision, 0),
      coalesce((item->>'carbs_g')::double precision, 0),
      coalesce((item->>'fat_g')::double precision, 0),
      coalesce(nullif(item->>'source', ''), 'manual'),
      coalesce((item->>'created_at')::timestamptz, now())
    )
    on conflict (id) do update set
      date = excluded.date,
      meal = excluded.meal,
      name = excluded.name,
      quantity = excluded.quantity,
      calories = excluded.calories,
      protein_g = excluded.protein_g,
      carbs_g = excluded.carbs_g,
      fat_g = excluded.fat_g,
      source = excluded.source
    where public.food_entries.user_id = p_user;
  end loop;
end;
$$;

revoke all on function public.save_food_meal(uuid, jsonb) from public, anon;
grant execute on function public.save_food_meal(uuid, jsonb) to authenticated, service_role;
