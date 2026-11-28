-- BNMC Nearby — upgrade 002: category questions and per-category types.
-- Run this ONCE in a project that already ran an earlier 001_initial.sql.
-- Safe to run again; keeps all existing data. (A fresh project only needs
-- the current 001_initial.sql, which already includes this.)
begin;

-- 1. Store the answers to each category's questions (hours, bedrooms, rate…)
alter table public.requests add column if not exists details jsonb not null default '{}'::jsonb;
alter table public.listings add column if not exists details jsonb not null default '{}'::jsonb;
alter table public.requests drop constraint if exists requests_details_check;
alter table public.requests add constraint requests_details_check
  check (jsonb_typeof(details) = 'object' and length(details::text) <= 3000);
grant insert (details) on public.requests to authenticated;

-- 2. Replace the old "type must equal category" rule with a list per category.
--    Existing rows (type = category) remain valid as "Other".
do $$
declare c record;
begin
  for c in select conname from pg_constraint
           where conrelid = 'public.requests'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) like '%listing_type%'
  loop
    execute format('alter table public.requests drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.requests add constraint requests_listing_type_check check (
  (category = 'housing' and listing_type in ('rent','room','sale'))
  or (category = 'food'    and listing_type in ('coffee','restaurant','bar','bakery','food_truck','grocery','food'))
  or (category = 'events'  and listing_type in ('music','talk','health','community','networking','sports','events'))
  or (category = 'parking' and listing_type in ('garage','lot','driveway','street','parking')));

-- 3. Publishing and revising now carry the answers along.
create or replace function public.review_request(p_request_id uuid, p_decision text, p_revision integer, p_comment text default null)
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

create or replace function public.revise_request(p_request_id uuid, p jsonb) returns integer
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

commit;
