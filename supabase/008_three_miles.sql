-- BNMC Nearby — upgrade 008: the neighborhood reaches 3 miles from BNMC (640 Ellicott St),
-- and parking permit requests record the permit type (daily / flex / monthly).
-- Visitors choose "Within 3 miles" (default) or "Within 1 mile" on the site.
-- Widening the boundary never invalidates existing listings. Safe to run again.
create or replace function public.within_campus(lat double precision, lng double precision) returns boolean language sql immutable set search_path = '' as $$
 select lat between -90 and 90 and lng between -180 and 180 and
  6371000 * 2 * asin(least(1.0, sqrt(power(sin(radians(lat - 42.8963)/2),2) + cos(radians(42.8963))*cos(radians(lat))*power(sin(radians(lng + 78.8689)/2),2)))) <= 4828.032;
$$;


-- Permit requests: which kind of BNMC permit (daily, flex or monthly)
do $$
begin
  if to_regclass('public.parking_signups') is not null then
    alter table public.parking_signups add column if not exists permit_type text check (permit_type in ('daily', 'flex', 'monthly'));
    grant insert (permit_type) on public.parking_signups to authenticated;
  end if;
end $$;

select public.within_campus(42.8533, -78.8689) as three_mile_boundary_active;
