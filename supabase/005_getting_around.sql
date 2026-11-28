-- BNMC Nearby — upgrade 005: getting around campus.
--   * parking_signups: in-app "request a BNMC parking permit" form, handled by
--     approvers who cover Parking (or all categories)
--   * reference_places: Metro Rail stations, bus stops, bike share, bike racks
--     and campus buildings (from OpenStreetMap) for the "Where are you going?" bot
--   * price becomes optional for Parking too (OpenStreetMap has no rates)
-- Safe to run more than once; keeps all data.

-- Price optional for food and parking only
alter table public.requests drop constraint if exists requests_price_required;
alter table public.requests add constraint requests_price_required
  check (price is not null or category in ('food', 'parking'));

-- New notification kind for parking permit requests
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in
  ('review_needed', 'changes_requested', 'rejected', 'published', 'search_match', 'parking_signup'));

-- ---------------------------------------------------------------------------
-- Places that help people get around (public, read-only)
-- ---------------------------------------------------------------------------
create table if not exists public.reference_places (
 id text primary key,                         -- e.g. 'node/123' (OpenStreetMap id)
 kind text not null check (kind in ('building', 'rail', 'bus', 'bike_share', 'bike_parking')),
 name text not null check (length(name) between 1 and 120),
 lat double precision not null check (lat between -90 and 90),
 lng double precision not null check (lng between -180 and 180),
 details jsonb not null default '{}'::jsonb,
 updated_at timestamptz not null default now()
);
create index if not exists reference_places_kind_idx on public.reference_places (kind);
alter table public.reference_places enable row level security;
revoke all on public.reference_places from anon, authenticated;
drop policy if exists reference_public_read on public.reference_places;
create policy reference_public_read on public.reference_places for select to anon, authenticated using (true);
grant select on public.reference_places to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Parking permit requests
-- ---------------------------------------------------------------------------
create or replace function public.is_parking_staff() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.approvers
                 where user_id = auth.uid() and is_active
                   and (cardinality(categories) = 0 or 'parking' = any(categories)));
$$;
revoke all on function public.is_parking_staff() from public, anon, authenticated;
grant execute on function public.is_parking_staff() to authenticated;

create table if not exists public.parking_signups (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 full_name text not null check (length(full_name) between 1 and 100),
 organization text not null check (length(organization) between 1 and 120),
 phone text check (length(phone) <= 40),
 destination text not null check (length(destination) between 1 and 200),
 arrive_by text check (length(arrive_by) <= 40),
 days_per_week integer check (days_per_week between 1 and 7),
 start_date date,
 needs text[] not null default '{}' check (needs <@ array['Accessible space', 'EV charging', 'Carpool', 'Motorcycle']),
 notes text check (length(notes) <= 1000),
 status text not null default 'new' check (status in ('new', 'contacted', 'assigned', 'closed')),
 staff_note text check (length(staff_note) <= 1000),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists parking_signups_status_idx on public.parking_signups (status, created_at);
create index if not exists parking_signups_user_idx on public.parking_signups (user_id, created_at desc);
alter table public.parking_signups enable row level security;
revoke all on public.parking_signups from anon, authenticated;
drop policy if exists parking_signup_insert on public.parking_signups;
create policy parking_signup_insert on public.parking_signups for insert to authenticated
 with check (user_id = auth.uid() and status = 'new' and staff_note is null);
drop policy if exists parking_signup_read on public.parking_signups;
create policy parking_signup_read on public.parking_signups for select to authenticated
 using (user_id = auth.uid() or public.is_parking_staff());
grant insert (full_name, organization, phone, destination, arrive_by, days_per_week, start_date, needs, notes)
 on public.parking_signups to authenticated;
grant select on public.parking_signups to authenticated;

-- Tell parking staff about each new request
create or replace function public.on_parking_signup() returns trigger language plpgsql security definer set search_path = '' as $$
begin
 insert into public.notifications(owner_id, kind, message)
 select a.user_id, 'parking_signup', new.full_name || ' — ' || new.destination
 from public.approvers a
 where a.is_active and (cardinality(a.categories) = 0 or 'parking' = any(a.categories));
 return new;
end; $$;
revoke all on function public.on_parking_signup() from public, anon, authenticated;
drop trigger if exists parking_signup_created on public.parking_signups;
create trigger parking_signup_created after insert on public.parking_signups
 for each row execute function public.on_parking_signup();

-- Staff update a request's status and internal note
create or replace function public.update_parking_signup(p_id uuid, p_status text, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
 if not public.is_parking_staff() then raise exception 'Parking staff access required' using errcode = '42501'; end if;
 if p_status not in ('new', 'contacted', 'assigned', 'closed') then raise exception 'Invalid status'; end if;
 update public.parking_signups set status = p_status, staff_note = nullif(trim(coalesce(p_note, '')), ''), updated_at = now()
 where id = p_id;
 if not found then raise exception 'Request not found'; end if;
end; $$;
revoke all on function public.update_parking_signup(uuid, text, text) from public, anon, authenticated;
grant execute on function public.update_parking_signup(uuid, text, text) to authenticated;
