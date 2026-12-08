-- Where each day's weight came from. A health-app import may replace a weight only when the stored weight came from
-- a health app. Weights saved before this column existed keep a null source, and null counts as manual (protected).
-- Nullable and additive: no existing row changes.

alter table public.daily_logs
  add column if not exists weight_source text
    check (weight_source in ('manual', 'apple_health', 'health_connect'));
