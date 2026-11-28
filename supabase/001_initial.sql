-- BNMC Nearby — initial schema (approval workflow version)
-- Run separately in staging and production projects. Never seed demo listings into production.
--
-- Seven-part workflow:
--   requests            what contributors submit (housing, food, events, parking)
--   approvers           who may review, for which categories, active or not
--   request_approvers   reviewers assigned to a particular request
--   approval_decisions  each reviewer's decision + comment, per revision
--   listings            approved copy the public site and map read
--   audit_log           append-only history of everything above
--   notifications       updates for approvers, contributors and saved searches
--   (+ saved_searches, which notifications match against)
--
-- Permission model is unchanged from the earlier version: the Node server
-- forwards each user's own access token with the publishable key, and
-- row-level security plus SECURITY DEFINER functions decide what they may do.
-- No service-role key is needed or wanted on the droplet.
begin;

-- ---------------------------------------------------------------------------
-- Campus boundary: three miles straight-line from BNMC, 640 Ellicott Street (42.8963, -78.8689)
-- ---------------------------------------------------------------------------
create function public.within_campus(lat double precision, lng double precision) returns boolean language sql immutable set search_path = '' as $$
 select lat between -90 and 90 and lng between -180 and 180 and
  6371000 * 2 * asin(least(1.0, sqrt(power(sin(radians(lat - 42.8963)/2),2) + cos(radians(42.8963))*cos(radians(lat))*power(sin(radians(lng + 78.8689)/2),2)))) <= 4828.032;  -- 3 miles
$$;

-- ---------------------------------------------------------------------------
-- approvers  (replaces the earlier public.staff table)
-- categories = '{}' means the approver reviews every category.
-- ---------------------------------------------------------------------------
create table public.approvers (
 user_id uuid primary key references auth.users(id) on delete cascade,
 display_name text not null check (length(display_name) between 1 and 100),
 categories text[] not null default '{}' check (categories <@ array['housing','food','events','parking']),
 is_active boolean not null default true,
 created_at timestamptz not null default now()
);
alter table public.approvers enable row level security;
revoke all on public.approvers from anon, authenticated;
create policy approver_self on public.approvers for select to authenticated using (user_id = auth.uid());
grant select on public.approvers to authenticated;
revoke insert, update, delete on public.approvers from anon, authenticated;

-- Kept under its original name because the server's /api/me calls it.
create function public.is_staff() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.approvers where user_id = auth.uid() and is_active);
$$;
revoke all on function public.is_staff() from public, anon, authenticated;
grant execute on function public.is_staff() to authenticated;

-- ---------------------------------------------------------------------------
-- requests: submissions and their workflow state
-- ---------------------------------------------------------------------------
create table public.requests (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references auth.users(id) on delete cascade,
 title text not null check (length(title) between 1 and 100),
 category text not null check (category in ('housing','food','events','parking')),
 listing_type text not null,
 price numeric(12,2) check (price between 0 and 100000000),  -- optional for food only (see below)
 unit text not null check (length(unit) between 1 and 80),
 address text not null check (length(address) between 1 and 200),
 lat double precision not null, lng double precision not null,
 facts text not null check (length(facts) between 1 and 180),
 description text not null check (length(description) between 1 and 2500),
 contact text not null check (length(contact) between 1 and 200),
 image text not null default '/placeholder.svg',
 event_at timestamptz,
 -- structured answers to the category's questions (hours, bedrooms, rate period…)
 details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object' and length(details::text) <= 3000),
 revision integer not null default 1 check (revision >= 1),
 status text not null default 'pending' check (status in ('pending','changes_requested','approved','rejected','withdrawn')),
 required_approvals integer not null default 1 check (required_approvals between 1 and 5),
 created_at timestamptz not null default now(),
 submitted_at timestamptz not null default now(),
 decided_at timestamptz,
 check (public.within_campus(lat, lng)),
 check (price is not null or category in ('food', 'parking')),
 check ((category = 'housing' and listing_type in ('rent','room','sale'))
     or (category = 'food'    and listing_type in ('coffee','restaurant','bar','bakery','food_truck','grocery','food'))
     or (category = 'events'  and listing_type in ('music','talk','health','community','networking','sports','events'))
     or (category = 'parking' and listing_type in ('garage','lot','driveway','street','parking'))),
 check (category <> 'events' or event_at is not null)
);
create index on public.requests (status, created_at);
create index on public.requests (owner_id, created_at desc);
alter table public.requests enable row level security;
revoke all on public.requests from anon, authenticated;

-- Contributors submit directly, but only as a fresh pending revision-1 request.
create policy submit_pending on public.requests for insert to authenticated
 with check (owner_id = auth.uid() and status = 'pending' and revision = 1 and required_approvals = 1
             and decided_at is null and image = '/placeholder.svg' and (category <> 'events' or event_at > now()));
grant insert (owner_id,title,category,listing_type,price,unit,address,lat,lng,facts,description,contact,event_at,details) on public.requests to authenticated;
revoke update, delete on public.requests from anon, authenticated;

-- ---------------------------------------------------------------------------
-- request_approvers
-- ---------------------------------------------------------------------------
create table public.request_approvers (
 request_id uuid not null references public.requests(id) on delete cascade,
 approver_id uuid not null references public.approvers(user_id) on delete cascade,
 assigned_at timestamptz not null default now(),
 primary key (request_id, approver_id)
);
create index on public.request_approvers (approver_id);
alter table public.request_approvers enable row level security;
revoke all on public.request_approvers from anon, authenticated;
create policy own_assignments on public.request_approvers for select to authenticated using (approver_id = auth.uid());
grant select on public.request_approvers to authenticated;
revoke insert, update, delete on public.request_approvers from anon, authenticated;

-- Helper used by policies (definer, so it can see assignments regardless of caller)
create function public.is_assigned(p_request uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.request_approvers ra join public.approvers a on a.user_id = ra.approver_id
                 where ra.request_id = p_request and ra.approver_id = auth.uid() and a.is_active);
$$;
revoke all on function public.is_assigned(uuid) from public, anon, authenticated;
grant execute on function public.is_assigned(uuid) to authenticated;

create policy own_or_assigned on public.requests for select to authenticated
 using (owner_id = auth.uid() or public.is_assigned(id));
grant select on public.requests to authenticated;

-- ---------------------------------------------------------------------------
-- approval_decisions: one per approver per revision
-- ---------------------------------------------------------------------------
create table public.approval_decisions (
 id uuid primary key default gen_random_uuid(),
 request_id uuid not null references public.requests(id) on delete cascade,
 approver_id uuid not null references public.approvers(user_id),
 revision integer not null,
 decision text not null check (decision in ('approve','reject','request_changes')),
 comment text check (length(comment) <= 1000),
 created_at timestamptz not null default now(),
 unique (request_id, approver_id, revision),
 check (decision = 'approve' or length(trim(coalesce(comment, ''))) > 0)
);
alter table public.approval_decisions enable row level security;
revoke all on public.approval_decisions from anon, authenticated;
create policy see_decisions on public.approval_decisions for select to authenticated
 using (public.is_assigned(request_id) or exists (select 1 from public.requests r where r.id = request_id and r.owner_id = auth.uid()));
grant select on public.approval_decisions to authenticated;
revoke insert, update, delete on public.approval_decisions from anon, authenticated;

-- ---------------------------------------------------------------------------
-- listings: public copy of approved requests
-- ---------------------------------------------------------------------------
create table public.listings (
 id uuid primary key default gen_random_uuid(),
 request_id uuid not null unique references public.requests(id) on delete cascade,
 owner_id uuid not null references auth.users(id) on delete cascade,
 title text not null, category text not null, listing_type text not null,
 price numeric(12,2), unit text not null, address text not null,
 lat double precision not null, lng double precision not null,
 facts text not null, description text not null, contact text not null,
 image text not null, event_at timestamptz,
 details jsonb not null default '{}'::jsonb,
 revision integer not null,
 is_published boolean not null default true,
 created_at timestamptz not null default now(),
 published_at timestamptz not null default now(),
 check (public.within_campus(lat, lng))
);
create index on public.listings (category, published_at desc) where is_published;
alter table public.listings enable row level security;
revoke all on public.listings from anon, authenticated;
create policy public_published on public.listings for select to anon, authenticated
 using (is_published and (event_at is null or event_at > now()));
grant select on public.listings to anon, authenticated;
revoke insert, update, delete on public.listings from anon, authenticated;

-- ---------------------------------------------------------------------------
-- audit_log (replaces review_log) — append-only
-- ---------------------------------------------------------------------------
create table public.audit_log (
 id bigint generated always as identity primary key,
 request_id uuid references public.requests(id) on delete set null,
 actor_id uuid references auth.users(id) on delete set null,
 action text not null check (action in ('submitted','assigned','revised','approved','rejected','changes_requested','published','withdrawn')),
 revision integer,
 detail jsonb not null default '{}'::jsonb,
 created_at timestamptz not null default now()
);
create index on public.audit_log (request_id, created_at);
alter table public.audit_log enable row level security;
revoke all on public.audit_log from anon, authenticated;
create policy approver_audit on public.audit_log for select to authenticated using (public.is_assigned(request_id));
grant select on public.audit_log to authenticated;
revoke insert, update, delete on public.audit_log from anon, authenticated;
create function public.audit_log_append_only() returns trigger language plpgsql set search_path = '' as $$
begin raise exception 'audit_log is append-only'; end; $$;
create trigger audit_log_append_only before update or delete on public.audit_log
 for each row execute function public.audit_log_append_only();

-- ---------------------------------------------------------------------------
-- saved_searches (unchanged)
-- ---------------------------------------------------------------------------
create table public.saved_searches(
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users(id) on delete cascade,
 category text not null default 'all' check(category in ('all','housing','food','events','parking')),
 type text not null default 'all' check(type in ('all','rent','room','sale')),
 query text not null default '' check(length(query)<=200), budget numeric not null default 0 check(budget>=0), created_at timestamptz not null default now()
);
alter table public.saved_searches enable row level security;
revoke all on public.saved_searches from anon, authenticated;
create policy own_searches on public.saved_searches for all to authenticated using(owner_id=auth.uid()) with check(owner_id=auth.uid());
grant select,insert,delete on public.saved_searches to authenticated;
revoke update on public.saved_searches from anon,authenticated;

-- ---------------------------------------------------------------------------
-- notifications: one table for all three audiences
--   review_needed       → approver
--   changes_requested   → contributor
--   rejected            → contributor
--   published           → contributor
--   search_match        → saved-search owner
-- sent_at is for a future email sender; seen is set from the website.
-- ---------------------------------------------------------------------------
create table public.notifications(
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references auth.users(id) on delete cascade,
 kind text not null check (kind in ('review_needed','changes_requested','rejected','published','search_match')),
 request_id uuid references public.requests(id) on delete cascade,
 listing_id uuid references public.listings(id) on delete cascade,
 search_id uuid references public.saved_searches(id) on delete cascade,
 message text,
 seen boolean not null default false,
 sent_at timestamptz,
 email_attempts integer not null default 0,
 email_next_at timestamptz,
 email_error text,
 created_at timestamptz not null default now(),
 unique (search_id, listing_id)
);
create index on public.notifications (owner_id, seen, created_at desc);
create index on public.notifications (created_at) where sent_at is null and email_attempts < 5;
alter table public.notifications enable row level security;
revoke all on public.notifications from anon, authenticated;
create policy own_updates on public.notifications for select to authenticated using(owner_id=auth.uid());
create policy mark_seen on public.notifications for update to authenticated using(owner_id=auth.uid()) with check(owner_id=auth.uid());
grant select on public.notifications to authenticated;
revoke insert,update,delete on public.notifications from anon,authenticated;
grant update(seen) on public.notifications to authenticated;

-- ===========================================================================
-- Workflow
-- ===========================================================================

-- On submission: assign active approvers for the category (never the submitter),
-- log it and tell the approvers.
create function public.on_request_submitted() returns trigger language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
 insert into public.request_approvers(request_id, approver_id)
 select new.id, a.user_id from public.approvers a
 where a.is_active and a.user_id <> new.owner_id
   and (cardinality(a.categories) = 0 or new.category = any(a.categories));
 get diagnostics n = row_count;
 insert into public.audit_log(request_id, actor_id, action, revision, detail)
 values (new.id, new.owner_id, 'submitted', new.revision, jsonb_build_object('assigned', n));
 insert into public.notifications(owner_id, kind, request_id, message)
 select ra.approver_id, 'review_needed', new.id, new.title
 from public.request_approvers ra where ra.request_id = new.id;
 return new;
end; $$;
revoke all on function public.on_request_submitted() from public, anon, authenticated;
create trigger request_submitted after insert on public.requests
 for each row execute function public.on_request_submitted();

-- Approver queue: pending requests assigned to me that I haven't decided on
-- at their current revision.
-- Approver queue: pending requests assigned to me that I haven't decided on at
-- their current revision, with every reviewer's past decisions and comments.
create function public.review_queue() returns jsonb language sql stable security definer set search_path = '' as $$
 select coalesce(jsonb_agg(to_jsonb(r) || jsonb_build_object(
   'approvals', (select count(*) from public.approval_decisions d
                 where d.request_id = r.id and d.revision = r.revision and d.decision = 'approve'),
   'history', coalesce((select jsonb_agg(jsonb_build_object(
       'approver', a2.display_name, 'decision', d.decision, 'comment', d.comment,
       'revision', d.revision, 'created_at', d.created_at) order by d.created_at)
     from public.approval_decisions d join public.approvers a2 on a2.user_id = d.approver_id
     where d.request_id = r.id), '[]'::jsonb)
  ) order by r.submitted_at), '[]'::jsonb)
 from public.requests r
 join public.request_approvers ra on ra.request_id = r.id and ra.approver_id = auth.uid()
 join public.approvers a on a.user_id = ra.approver_id and a.is_active
 where r.status = 'pending'
   and not exists (select 1 from public.approval_decisions d
                   where d.request_id = r.id and d.approver_id = auth.uid() and d.revision = r.revision);
$$;
revoke all on function public.review_queue() from public, anon, authenticated;
grant execute on function public.review_queue() to authenticated;

-- One reviewer's decision. p_revision must equal the current revision so
-- nobody approves a version they didn't see.
--   any reject → rejected · any request_changes → changes_requested
--   approvals ≥ required_approvals → approved and published
create function public.review_request(p_request_id uuid, p_decision text, p_revision integer, p_comment text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.requests; approvals integer; new_status text := 'pending'; new_listing uuid;
begin
 if p_decision not in ('approve','reject','request_changes') then raise exception 'Invalid decision'; end if;
 select * into r from public.requests where id = p_request_id for update;
 if not found then raise exception 'Request not found'; end if;
 if not public.is_assigned(p_request_id) then raise exception 'You are not assigned to review this request' using errcode = '42501'; end if;
 if r.status <> 'pending' then raise exception 'Request is no longer pending'; end if;
 if r.revision <> p_revision then raise exception 'This request was revised. Reload to review the latest version.'; end if;
 if p_decision = 'approve' and r.event_at is not null and r.event_at <= now() then raise exception 'Event has already passed'; end if;

 insert into public.approval_decisions(request_id, approver_id, revision, decision, comment)
 values (p_request_id, auth.uid(), p_revision, p_decision, nullif(trim(p_comment), ''));

 if p_decision = 'reject' then new_status := 'rejected';
 elsif p_decision = 'request_changes' then new_status := 'changes_requested';
 else
  select count(*) into approvals from public.approval_decisions
  where request_id = p_request_id and revision = p_revision and decision = 'approve';
  if approvals >= r.required_approvals then new_status := 'approved'; end if;
 end if;

 insert into public.audit_log(request_id, actor_id, action, revision, detail)
 values (p_request_id, auth.uid(),
         case p_decision when 'approve' then 'approved' when 'reject' then 'rejected' else 'changes_requested' end,
         p_revision, jsonb_build_object('comment', p_comment, 'result', new_status));

 if new_status <> 'pending' then
  update public.requests set status = new_status, decided_at = now() where id = p_request_id;
 end if;

 if new_status = 'approved' then
  insert into public.listings(request_id, owner_id, title, category, listing_type, price, unit, address, lat, lng,
                              facts, description, contact, image, event_at, details, revision)
  values (r.id, r.owner_id, r.title, r.category, r.listing_type, r.price, r.unit, r.address, r.lat, r.lng,
          r.facts, r.description, r.contact, r.image, r.event_at, r.details, r.revision)
  returning id into new_listing;
  insert into public.audit_log(request_id, actor_id, action, revision, detail)
  values (p_request_id, auth.uid(), 'published', p_revision, jsonb_build_object('listing_id', new_listing));
  insert into public.notifications(owner_id, kind, request_id, listing_id, message)
  values (r.owner_id, 'published', r.id, new_listing, r.title);
 elsif new_status in ('rejected','changes_requested') then
  insert into public.notifications(owner_id, kind, request_id, message)
  values (r.owner_id, new_status, r.id, p_comment);
 end if;
 return new_status;
end; $$;
revoke all on function public.review_request(uuid,text,integer,text) from public, anon, authenticated;
grant execute on function public.review_request(uuid,text,integer,text) to authenticated;

-- Contributor revises after changes were requested (or while still pending).
-- Bumps the revision so earlier approvals no longer count; approvers are re-notified.
create function public.revise_request(p_request_id uuid, p jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare r public.requests;
begin
 select * into r from public.requests where id = p_request_id for update;
 if not found or r.owner_id <> auth.uid() then raise exception 'Request not found' using errcode = '42501'; end if;
 if r.status not in ('pending','changes_requested') then raise exception 'This request can no longer be edited'; end if;
 update public.requests set
  title = p->>'title', category = p->>'category', listing_type = p->>'listing_type',
  price = (p->>'price')::numeric, unit = p->>'unit', address = p->>'address',
  lat = (p->>'lat')::double precision, lng = (p->>'lng')::double precision,
  facts = p->>'facts', description = p->>'description', contact = p->>'contact',
  event_at = (p->>'event_at')::timestamptz,
  details = coalesce(p->'details', '{}'::jsonb),
  revision = r.revision + 1, status = 'pending', submitted_at = now(), decided_at = null
 where id = p_request_id;
 insert into public.audit_log(request_id, actor_id, action, revision) values (p_request_id, auth.uid(), 'revised', r.revision + 1);
 insert into public.notifications(owner_id, kind, request_id, message)
 select ra.approver_id, 'review_needed', p_request_id, p->>'title'
 from public.request_approvers ra join public.approvers a on a.user_id = ra.approver_id and a.is_active
 where ra.request_id = p_request_id;
 return r.revision + 1;
end; $$;
revoke all on function public.revise_request(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.revise_request(uuid,jsonb) to authenticated;

create function public.withdraw_request(p_request_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
 update public.requests set status = 'withdrawn', decided_at = now()
 where id = p_request_id and owner_id = auth.uid() and status in ('pending','changes_requested');
 if not found then raise exception 'Request not found or already decided' using errcode = '42501'; end if;
 insert into public.audit_log(request_id, actor_id, action) values (p_request_id, auth.uid(), 'withdrawn');
end; $$;
revoke all on function public.withdraw_request(uuid) from public, anon, authenticated;
grant execute on function public.withdraw_request(uuid) to authenticated;

-- Saved-search matching runs whenever a listing is published, even with the site closed.
create function public.notify_listing_matches() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.notifications(owner_id, kind, search_id, listing_id, message)
 select s.owner_id, 'search_match', s.id, new.id, new.title from public.saved_searches s
 where s.owner_id <> new.owner_id
 and (s.category='all' or s.category=new.category) and (s.type='all' or s.type=new.listing_type)
 and (s.budget=0 or new.price<=s.budget)
 and (s.query='' or position(lower(s.query) in lower(new.title||' '||new.address||' '||new.description||' '||new.facts))>0)
 and (new.event_at is null or new.event_at>now())
 on conflict(search_id,listing_id) do nothing;
 return new;
end; $$;
revoke all on function public.notify_listing_matches() from public, anon, authenticated;
create trigger match_published_listings after insert on public.listings
 for each row execute function public.notify_listing_matches();

-- ===========================================================================
-- Email outbox (Mailgun sender on the droplet)
-- The sender has no user account and no service-role key. It holds one long
-- random NOTIFIER_KEY; only its SHA-256 is stored here. The key can do exactly
-- two things: claim a batch of unsent notifications, and record the result.
-- ===========================================================================
create table public.notifier_keys (
 key_hash bytea primary key,
 label text not null default 'droplet',
 created_at timestamptz not null default now()
);
alter table public.notifier_keys enable row level security;
revoke all on public.notifier_keys from anon, authenticated;

create function public.notifier_ok(p_key text) returns boolean language sql stable security definer set search_path = '' as $$
 select length(coalesce(p_key, '')) >= 32
    and exists (select 1 from public.notifier_keys where key_hash = sha256(convert_to(p_key, 'UTF8')));
$$;
revoke all on function public.notifier_ok(text) from public, anon, authenticated;

-- Claims up to p_limit notifications (last 7 days, fewer than 5 attempts,
-- not leased) and leases them with exponential backoff so a crash or a
-- second sender doesn't double-send. Returns what's needed to write the email.
create function public.claim_email_batch(p_key text, p_limit integer default 20) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare out jsonb;
begin
 if not public.notifier_ok(p_key) then raise exception 'Not authorized' using errcode = '42501'; end if;
 with picked as (
  select n.id from public.notifications n
  where n.sent_at is null and n.email_attempts < 5
    and (n.email_next_at is null or n.email_next_at <= now())
    and n.created_at > now() - interval '7 days'
  order by n.created_at
  limit least(greatest(p_limit, 1), 100)
  for update skip locked
 ), leased as (
  update public.notifications n
  set email_attempts = n.email_attempts + 1,
      email_next_at = now() + make_interval(mins => (2 ^ n.email_attempts)::int * 2)
  from picked where n.id = picked.id
  returning n.*
 )
 select coalesce(jsonb_agg(jsonb_build_object(
   'id', l.id, 'kind', l.kind, 'message', l.message, 'to', u.email,
   'request_id', l.request_id, 'listing_id', l.listing_id,
   'title', coalesce(li.title, r.title), 'category', coalesce(li.category, r.category),
   'revision', r.revision
 ) order by l.created_at), '[]'::jsonb) into out
 from leased l
 join auth.users u on u.id = l.owner_id
 left join public.requests r on r.id = l.request_id
 left join public.listings li on li.id = l.listing_id
 where u.email is not null;
 return out;
end; $$;
revoke all on function public.claim_email_batch(text, integer) from public, anon, authenticated;
grant execute on function public.claim_email_batch(text, integer) to anon;

create function public.record_email_result(p_key text, p_id uuid, p_error text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
 if not public.notifier_ok(p_key) then raise exception 'Not authorized' using errcode = '42501'; end if;
 if p_error is null then
  update public.notifications set sent_at = now(), email_error = null, email_next_at = null where id = p_id;
 else
  update public.notifications set email_error = left(p_error, 500) where id = p_id;
 end if;
end; $$;
revoke all on function public.record_email_result(text, uuid, text) from public, anon, authenticated;
grant execute on function public.record_email_result(text, uuid, text) to anon;

commit;

-- ===========================================================================
-- Getting around (same as upgrade 005)
-- ===========================================================================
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

-- ===========================================================================
-- Listing images and website details (same as upgrade 006)
-- ===========================================================================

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

-- ===========================================================================
-- BNMC-managed parking (same as upgrade 007)
-- ===========================================================================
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

-- Permit type on parking requests (same as upgrade 008)
alter table public.parking_signups add column if not exists permit_type text check (permit_type in ('daily', 'flex', 'monthly'));
grant insert (permit_type) on public.parking_signups to authenticated;

-- Add a trusted reviewer manually using their Auth user UUID (never allow users to assign this role).
-- categories '{}' = all categories; or e.g. '{housing,parking}'.
-- insert into public.approvers(user_id, display_name, categories) values ('AUTH-USER-UUID', 'Name', '{}');
-- Allow the droplet's email sender (generate the key with: openssl rand -hex 32,
-- put it in the droplet env file as NOTIFIER_KEY, and store only its hash here):
-- insert into public.notifier_keys(key_hash) values (sha256(convert_to('PASTE-KEY-HERE', 'UTF8')));
-- To require two approvals for a request: update public.requests set required_approvals = 2 where id = '...';
