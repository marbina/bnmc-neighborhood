-- BNMC Nearby — upgrade 007: mark parking that BNMC manages.
--   * listings.bnmc_managed: staff tick "Operated by BNMC" when approving a parking
--     place (or later). The bot lists these first; others show as nearby parking.
--   * parking_signups.preferred_lot: which BNMC lot the requester would like
-- Safe to run more than once; keeps all data.

alter table public.listings add column if not exists bnmc_managed boolean not null default false;
alter table public.listings add column if not exists updated_at timestamptz not null default now();

create or replace function public.set_bnmc_managed(p_listing uuid, p_value boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
 if not public.is_parking_staff() then raise exception 'Parking staff access required' using errcode = '42501'; end if;
 update public.listings set bnmc_managed = coalesce(p_value, false), updated_at = now()
 where id = p_listing and category = 'parking';
 if not found then raise exception 'Parking listing not found'; end if;
end; $$;
revoke all on function public.set_bnmc_managed(uuid, boolean) from public, anon, authenticated;
grant execute on function public.set_bnmc_managed(uuid, boolean) to authenticated;

do $$
begin
  if to_regclass('public.parking_signups') is not null then
    alter table public.parking_signups add column if not exists preferred_lot text check (length(preferred_lot) <= 120);
    grant insert (preferred_lot) on public.parking_signups to authenticated;
  end if;
end $$;
