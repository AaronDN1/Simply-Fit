-- Phase 2: an append-only record of what each person agreed to, one row per document and version.
--
-- Before this, acceptance was one row per user (account_consents) holding one combined version, overwritten on
-- every acceptance. That cannot show which document a person agreed to, or when, and it forced one re-prompt
-- for every change to any document. consent_history keeps every acceptance. The server decides which version of
-- each document is required, and a person is prompted only for a document whose required version they lack.
--
-- account_consents is kept for now (admin view, data export) and is still written on every acceptance.

create table if not exists public.consent_history (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  document text not null check (document in ('terms', 'privacy', 'ai_health_data')),
  version text not null check (length(version) between 1 and 64),
  accepted_at timestamptz not null default now(),
  source text not null check (source in ('gate', 'signup', 'oauth', 'backfill'))
);
create index if not exists consent_history_user on public.consent_history (user_id, document, accepted_at desc);

alter table public.consent_history enable row level security;
revoke all on table public.consent_history from anon, authenticated;
grant select on table public.consent_history to authenticated;

drop policy if exists "read own consent history" on public.consent_history;
create policy "read own consent history" on public.consent_history
  for select to authenticated
  using (auth.uid() = user_id);

-- Append-only for everyone, the service role included. The one exception is the cascade that runs when the
-- account itself is deleted (the person's right to erase their data): by then the auth.users row is gone.
create or replace function public.consent_history_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and not exists (select 1 from auth.users u where u.id = old.user_id) then
    return old;
  end if;
  raise exception 'consent_history is append-only';
end;
$$;

drop trigger if exists consent_history_no_change on public.consent_history;
create trigger consent_history_no_change
  before update or delete on public.consent_history
  for each row execute function public.consent_history_append_only();

-- Existing acceptances count for both documents they covered at the time. Safe to run twice.
insert into public.consent_history (user_id, document, version, accepted_at, source)
select c.user_id, d.document, c.version, c.accepted_at, 'backfill'
from public.account_consents c
cross join (values ('terms'), ('privacy')) as d (document)
where not exists (
  select 1 from public.consent_history h where h.user_id = c.user_id and h.document = d.document and h.version = c.version
);

-- The cloud AI switch no longer exists. Its stored value (settings.privacy.aiUsesHistory, true or absent for every
-- current account) is left in place and ignored by the app. Rewriting every profile row would bump updated_at and
-- trip other open tabs' version checks for no benefit.
