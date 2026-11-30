-- Retired. Signup is open. This file used to block new accounts without an invite.
-- If it was already applied, 0006_open_signup.sql removes that lock.

drop trigger if exists auth_beta_invite on auth.users;
drop function if exists public.enforce_beta_invite();
