-- Removes the invite-only lock if 0005 was applied while it still created one.

drop trigger if exists auth_beta_invite on auth.users;
drop function if exists public.enforce_beta_invite();
