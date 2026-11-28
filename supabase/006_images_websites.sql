-- BNMC Nearby — upgrade 006: listing images from business websites, website/phone details.
--   * listings.image_mode: 'auto' (fetch the business's own image from its website, the
--     default), 'none' (staff removed it) or 'custom' (staff supplied an image URL)
--   * set_listing_image(): staff-only way to change that
--   * fills details.website / details.phone from the contact field of existing listings
-- Safe to run more than once; keeps all data.

alter table public.listings add column if not exists image_mode text not null default 'auto';
alter table public.listings add column if not exists updated_at timestamptz not null default now();
alter table public.listings drop constraint if exists listings_image_mode_check;
alter table public.listings add constraint listings_image_mode_check check (image_mode in ('auto', 'none', 'custom'));

create or replace function public.set_listing_image(p_listing uuid, p_mode text, p_url text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
 if not public.is_staff() then raise exception 'Staff access required' using errcode = '42501'; end if;
 if p_mode not in ('auto', 'none', 'custom') then raise exception 'Invalid image mode'; end if;
 if p_mode = 'custom' and (p_url is null or p_url !~ '^https://[^\s]+$' or length(p_url) > 500 or p_url ~* '\.svg(\?|$)') then
   raise exception 'Use a https:// link to a PNG, JPEG, WebP or GIF image';
 end if;
 update public.listings
 set image_mode = p_mode,
     image = case when p_mode = 'custom' then p_url else '/placeholder.svg' end,
     updated_at = now()
 where id = p_listing;
 if not found then raise exception 'Listing not found'; end if;
end; $$;
revoke all on function public.set_listing_image(uuid, text, text) from public, anon, authenticated;
grant execute on function public.set_listing_image(uuid, text, text) to authenticated;


-- Backfill website / phone into details (rows still inside the campus circle)
update public.requests set details = details
  || case when contact ~* '^https?://' and contact !~* 'openstreetmap\.org' and not details ? 'website' then jsonb_build_object('website', contact) else '{}'::jsonb end
  || case when contact ~ '^\+?[0-9][0-9 ().-]{6,}$' and not details ? 'phone' then jsonb_build_object('phone', contact) else '{}'::jsonb end
where public.within_campus(lat, lng)
  and ((contact ~* '^https?://' and contact !~* 'openstreetmap\.org' and not details ? 'website')
    or (contact ~ '^\+?[0-9][0-9 ().-]{6,}$' and not details ? 'phone'));

update public.listings set details = details
  || case when contact ~* '^https?://' and contact !~* 'openstreetmap\.org' and not details ? 'website' then jsonb_build_object('website', contact) else '{}'::jsonb end
  || case when contact ~ '^\+?[0-9][0-9 ().-]{6,}$' and not details ? 'phone' then jsonb_build_object('phone', contact) else '{}'::jsonb end
where public.within_campus(lat, lng)
  and ((contact ~* '^https?://' and contact !~* 'openstreetmap\.org' and not details ? 'website')
    or (contact ~ '^\+?[0-9][0-9 ().-]{6,}$' and not details ? 'phone'));

-- BNMC's own website on its campus place (used by the bot)
do $$
begin
  if to_regclass('public.reference_places') is not null then
    update public.reference_places set details = details || '{"website": "https://bnmc.org/"}'::jsonb
    where id = 'bnmc/640-ellicott';
  end if;
end $$;

select
  (select count(*) from public.listings where details ? 'website') as listings_with_website,
  (select count(*) from public.listings where details ? 'phone') as listings_with_phone;
