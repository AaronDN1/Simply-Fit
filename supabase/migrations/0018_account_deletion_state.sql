-- The checkpoint lives on the server-owned row that cascades when the Auth
-- user is removed. Normal Stripe updates leave this state alone.
alter table public.billing_accounts
  add column deletion_state text
  check (deletion_state in ('closing_billing', 'billing_closed'));
