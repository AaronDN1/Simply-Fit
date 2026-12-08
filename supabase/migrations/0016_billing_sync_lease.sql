-- All server instances share this lease when reconciling a Stripe customer.
create table if not exists public.billing_sync_leases (
  customer_id text primary key,
  token uuid not null,
  expires_at timestamptz not null
);
alter table public.billing_sync_leases enable row level security;
revoke all on table public.billing_sync_leases from public, anon, authenticated;

create or replace function public.claim_billing_sync(p_customer text, p_token uuid)
returns boolean
language sql security invoker set search_path = ''
as $$
  with claimed as (
    insert into public.billing_sync_leases as held (customer_id, token, expires_at)
    values (p_customer, p_token, clock_timestamp() + interval '3 minutes')
    on conflict (customer_id) do update
    set token = excluded.token, expires_at = excluded.expires_at
    where held.expires_at <= clock_timestamp()
    returning 1
  )
  select exists (select 1 from claimed);
$$;

create or replace function public.release_billing_sync(p_customer text, p_token uuid)
returns void
language sql security invoker set search_path = ''
as $$
  delete from public.billing_sync_leases where customer_id = p_customer and token = p_token;
$$;

revoke all on function public.claim_billing_sync(text, uuid), public.release_billing_sync(text, uuid) from public, anon, authenticated;
grant execute on function public.claim_billing_sync(text, uuid), public.release_billing_sync(text, uuid) to service_role;
