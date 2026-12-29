-- Keep identity data tied to Auth even when it changes outside this app.
create or replace function public.protect_profile_authority()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  new.settings := coalesce(new.settings, '{}'::jsonb) - 'access' - 'billing' - 'legal';
  select u.email into new.email from auth.users u where u.id = new.id;
  return new;
end;
$$;

create function public.sync_verified_email()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  update public.profiles set email = new.email where id = new.id;
  return new;
end;
$$;
revoke all on function public.sync_verified_email() from public, anon, authenticated;
create trigger sync_verified_email after update of email on auth.users
  for each row when (new.email is distinct from old.email)
  execute function public.sync_verified_email();
update public.profiles p set email = u.email from auth.users u
  where p.id = u.id and p.email is distinct from u.email;

-- A previously issued token must not provide access after account suspension.
-- Keep the billing row readable so the app can explain why access stopped.
create function public.account_enabled()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.billing_accounts
    where user_id = auth.uid() and disabled_at is null)
$$;
revoke all on function public.account_enabled() from public, anon;
grant execute on function public.account_enabled() to authenticated, service_role;

do $$
declare t text;
begin
  foreach t in array array['profiles','food_entries','cardio_entries','daily_logs','workout_logs','account_consents','consent_history']
  loop
    execute format('create policy require_enabled on public.%I as restrictive for all to authenticated
      using ((select public.account_enabled())) with check ((select public.account_enabled()))', t);
  end loop;
end;
$$;

-- Apply the same invariant to service-role admin writes and user writes.
create function public.prevent_log_transfer()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if old.user_id is distinct from new.user_id then
    raise exception 'Cannot transfer a log between accounts' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.prevent_log_transfer() from public, anon, authenticated;
create trigger prevent_transfer before update on public.food_entries for each row execute function public.prevent_log_transfer();
create trigger prevent_transfer before update on public.cardio_entries for each row execute function public.prevent_log_transfer();
create trigger prevent_transfer before update on public.workout_logs for each row execute function public.prevent_log_transfer();
