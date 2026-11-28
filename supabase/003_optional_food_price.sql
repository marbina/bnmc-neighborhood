-- BNMC Nearby — upgrade 003: price is optional for Food & coffee.
-- Run ONCE in a project that already ran 001 (and 002). Safe to run again;
-- keeps all data. A fresh project only needs the current 001_initial.sql.
begin;

alter table public.requests alter column price drop not null;
alter table public.listings alter column price drop not null;

alter table public.requests drop constraint if exists requests_price_required;
alter table public.requests add constraint requests_price_required
  check (price is not null or category = 'food');

commit;
