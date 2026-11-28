-- BNMC Nearby — upgrade 004: centre the one-mile neighborhood on BNMC,
-- 640 Ellicott Street, Buffalo NY (42.8963, -78.8689), out to 3 miles (see 008). Safe to run again.
-- Existing rows aren't changed. Listings that now fall outside the circle stop
-- appearing on the site; the last query shows how many.
create or replace function public.within_campus(lat double precision, lng double precision) returns boolean language sql immutable set search_path = '' as $$
 select lat between -90 and 90 and lng between -180 and 180 and
  6371000 * 2 * asin(least(1.0, sqrt(power(sin(radians(lat - 42.8963)/2),2) + cos(radians(42.8963))*cos(radians(lat))*power(sin(radians(lng + 78.8689)/2),2)))) <= 4828.032;  -- 3 miles
$$;

select count(*) filter (where public.within_campus(lat, lng)) as listings_inside,
       count(*) filter (where not public.within_campus(lat, lng)) as listings_now_outside
from public.listings where is_published;
