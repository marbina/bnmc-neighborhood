-- Apply once AFTER existing migrations 001–008. Additive; no listing data is deleted.
-- Existing non-event listings receive a new confirmation window from migration time.
begin;
alter table public.requests add column accessibility jsonb not null default '{}';
alter table public.requests add column event_end_at timestamptz;
alter table public.requests add column supersedes_listing_id uuid references public.listings(id);
alter table public.listings add column accessibility jsonb not null default '{}';
alter table public.listings add column event_end_at timestamptz;
alter table public.listings add column expires_at timestamptz;
alter table public.listings add column last_confirmed_at timestamptz not null default now();
create function public.valid_accessibility(p jsonb) returns boolean language sql immutable set search_path='' as $$
 select jsonb_typeof(p)='object' and length(p::text)<=1000 and not exists (
  select 1 from jsonb_each(p) e where
    (e.key not in ('step_free','accessible_bathroom','accessible_parking','elevator','quiet_space','notes'))
    or (e.key='notes' and (jsonb_typeof(e.value)<>'string' or length(e.value #>> '{}')>500))
    or (e.key<>'notes' and (jsonb_typeof(e.value)<>'string' or e.value #>> '{}' not in ('yes','no','unknown'))));
$$;
alter table public.requests add constraint request_accessibility_valid check(public.valid_accessibility(accessibility));
alter table public.requests add constraint request_event_end_valid check(event_end_at is null or (category='events' and event_end_at>event_at and event_end_at<=event_at+interval '31 days'));
alter table public.listings add constraint listing_accessibility_valid check(public.valid_accessibility(accessibility));
grant insert(accessibility,event_end_at) on public.requests to authenticated;
update public.listings set event_end_at=event_at+interval '2 hours' where category='events';
update public.listings set expires_at=case when category='events' then event_end_at when category='food' then now()+interval '90 days' else now()+interval '30 days' end;
alter table public.listings alter column expires_at set not null;
drop policy public_published on public.listings;
create policy public_published on public.listings for select to anon,authenticated using(is_published and expires_at>now());
create index listing_expiration on public.listings(expires_at) where is_published;
create unique index one_pending_listing_revision on public.requests(supersedes_listing_id) where supersedes_listing_id is not null and status in ('pending','changes_requested');

-- Copy new fields on publication, and retire a previous listing only once its
-- replacement has passed the existing assigned-approver workflow.
create function public.community_listing_published() returns trigger language plpgsql security definer set search_path='' as $$
declare r public.requests;
begin
 select * into r from public.requests where id=new.request_id;
 new.accessibility=r.accessibility;
 new.event_end_at=case when new.category='events' then coalesce(r.event_end_at,new.event_at+interval '2 hours') else null end;
 new.last_confirmed_at=now();
 new.expires_at=case when new.category='events' then new.event_end_at when new.category='food' then now()+interval '90 days' else now()+interval '30 days' end;
 if new.expires_at<=now() then raise exception 'Cannot publish an expired listing'; end if;
 if r.supersedes_listing_id is not null then
  update public.listings set is_published=false where id=r.supersedes_listing_id and owner_id=new.owner_id;
 end if;
 return new;
end; $$;
revoke all on function public.community_listing_published() from public,anon,authenticated;
create trigger community_on_publish before insert on public.listings for each row execute function public.community_listing_published();

-- Preserve the existing revision validation/assignment/history logic.
alter function public.revise_request(uuid,jsonb) rename to revise_request_before_community;
revoke all on function public.revise_request_before_community(uuid,jsonb) from public,anon,authenticated;
create function public.revise_request(p_request_id uuid,p jsonb) returns integer language plpgsql security definer set search_path='' as $$
declare r public.requests; v integer;
begin
 select * into r from public.requests where id=p_request_id for update;
 if not found or r.owner_id<>auth.uid() or auth.uid() is null then raise exception 'Request not found' using errcode='42501'; end if;
 if r.status not in ('pending','changes_requested') then raise exception 'This request can no longer be edited'; end if;
 v:=r.revision+1;
 update public.requests set title=p->>'title',category=p->>'category',listing_type=p->>'listing_type',price=(p->>'price')::numeric,unit=p->>'unit',address=p->>'address',lat=(p->>'lat')::double precision,lng=(p->>'lng')::double precision,facts=p->>'facts',description=p->>'description',contact=p->>'contact',event_at=nullif(p->>'event_at','')::timestamptz,details=coalesce(p->'details','{}'::jsonb),accessibility=coalesce(p->'accessibility','{}'::jsonb),event_end_at=nullif(p->>'event_end_at','')::timestamptz,revision=v,status='pending',submitted_at=now(),decided_at=null where id=r.id;
 delete from public.request_approvers where request_id=r.id;
 insert into public.request_approvers(request_id,approver_id) select r.id,a.user_id from public.approvers a where a.is_active and a.user_id<>r.owner_id and (cardinality(a.categories)=0 or p->>'category'=any(a.categories));
 insert into public.audit_log(request_id,actor_id,action,revision) values(r.id,auth.uid(),'revised',v);
 insert into public.notifications(owner_id,kind,request_id,message) select ra.approver_id,'review_needed',r.id,p->>'title' from public.request_approvers ra where ra.request_id=r.id;
 return v;
end; $$;
revoke all on function public.revise_request(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.revise_request(uuid,jsonb) to authenticated;

create function public.submit_listing_revision(p_listing uuid,p jsonb default null) returns uuid language plpgsql security definer set search_path='' as $$
declare l public.listings; r public.requests; v uuid;
begin
 if auth.uid() is null then raise exception 'Sign in first' using errcode='42501'; end if;
 select * into l from public.listings where id=p_listing and owner_id=auth.uid() for update;
 if not found then raise exception 'Listing not found' using errcode='42501'; end if;
 if exists(select 1 from public.requests r2 join public.listings l2 on l2.request_id=r2.id where r2.supersedes_listing_id=l.id) then raise exception 'This listing was replaced. Renew or edit the latest listing in your dashboard'; end if;
 if exists(select 1 from public.requests where supersedes_listing_id=l.id and status in ('pending','changes_requested')) then raise exception 'A renewal or edit is already waiting for review'; end if;
 select * into r from public.requests where id=l.request_id;
 insert into public.requests(owner_id,title,category,listing_type,price,unit,address,lat,lng,facts,description,contact,event_at,details,accessibility,event_end_at,supersedes_listing_id,required_approvals)
 values(auth.uid(),r.title,r.category,r.listing_type,r.price,r.unit,r.address,r.lat,r.lng,r.facts,r.description,r.contact,r.event_at,r.details,r.accessibility,r.event_end_at,l.id,r.required_approvals) returning id into v;
 if p is not null then perform public.revise_request(v,p); end if;
 if exists(select 1 from public.requests where id=v and category='events' and event_at<=now()) then raise exception 'Set a future start and end time to renew an event'; end if;
 return v;
end; $$;
revoke all on function public.submit_listing_revision(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.submit_listing_revision(uuid,jsonb) to authenticated;

create function public.unpublish_own_listing(p_listing uuid,p_reason text) returns void language plpgsql security definer set search_path='' as $$
declare l public.listings;
begin
 if length(trim(coalesce(p_reason,''))) not between 3 and 300 then raise exception 'Provide a reason'; end if;
 select * into l from public.listings where id=p_listing and owner_id=auth.uid() for update;
 if not found then raise exception 'Listing not found' using errcode='42501'; end if;
 update public.listings set is_published=false where id=l.id;
 insert into public.audit_log(request_id,actor_id,action,detail) values(l.request_id,auth.uid(),'withdrawn',jsonb_build_object('listing_id',l.id,'reason',p_reason));
end; $$;
revoke all on function public.unpublish_own_listing(uuid,text) from public,anon,authenticated;
grant execute on function public.unpublish_own_listing(uuid,text) to authenticated;

-- Category moderators receive reports; contributors cannot self-assign access.
create function public.can_moderate(p_listing uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.listings l join public.approvers a on a.user_id=auth.uid() and a.is_active where l.id=p_listing and l.owner_id<>auth.uid() and (cardinality(a.categories)=0 or l.category=any(a.categories)));
$$;
revoke all on function public.can_moderate(uuid) from public,anon,authenticated;
grant execute on function public.can_moderate(uuid) to authenticated;
create table public.problem_reports(
 id uuid primary key default gen_random_uuid(),listing_id uuid not null references public.listings(id),
 reporter_id uuid not null references auth.users(id), reason text not null check(reason in ('unavailable','incorrect','scam','accessibility','duplicate','other')),
 detail text not null check(length(detail) between 10 and 1000),status text not null default 'new' check(status in ('new','investigating','resolved','dismissed')),
 resolution text,moderator_id uuid references auth.users(id),created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create unique index one_open_report_per_person on public.problem_reports(listing_id,reporter_id) where status in ('new','investigating');
alter table public.problem_reports enable row level security;
revoke all on public.problem_reports from public,anon,authenticated;
create policy read_own_or_moderated_report on public.problem_reports for select to authenticated using(reporter_id=auth.uid() or public.can_moderate(listing_id));
grant select on public.problem_reports to authenticated;
create table public.report_history(id bigint generated always as identity primary key,report_id uuid not null references public.problem_reports(id),actor_id uuid not null references auth.users(id),status text not null,note text not null,created_at timestamptz not null default now());
alter table public.report_history enable row level security;
revoke all on public.report_history from public,anon,authenticated;
create policy report_history_visible on public.report_history for select to authenticated using(exists(select 1 from public.problem_reports r where r.id=report_id and (r.reporter_id=auth.uid() or public.can_moderate(r.listing_id))));
grant select on public.report_history to authenticated;
create trigger report_history_append_only before update or delete on public.report_history for each row execute function public.audit_log_append_only();
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check(kind in ('review_needed','changes_requested','rejected','published','search_match','parking_signup','report_received','report_update','listing_expiring'));

create function public.submit_report(p_listing uuid,p_reason text,p_detail text) returns uuid language plpgsql security definer set search_path='' as $$
declare l public.listings; v uuid;
begin
 if auth.uid() is null then raise exception 'Sign in first' using errcode='42501'; end if;
 select * into l from public.listings where id=p_listing and is_published and expires_at>now();
 if not found then raise exception 'Listing is no longer available'; end if;
 -- Serialize per reporter, so concurrent requests cannot bypass the daily limit.
 perform pg_advisory_xact_lock(hashtext(auth.uid()::text));
 if (select count(*) from public.problem_reports where reporter_id=auth.uid() and created_at>now()-interval '1 day')>=5 then raise exception 'Report limit reached. Try again tomorrow'; end if;
 insert into public.problem_reports(listing_id,reporter_id,reason,detail) values(l.id,auth.uid(),p_reason,trim(p_detail)) returning id into v;
 insert into public.report_history(report_id,actor_id,status,note) values(v,auth.uid(),'new',trim(p_detail));
 insert into public.notifications(owner_id,kind,listing_id,message)
 select a.user_id,'report_received',l.id,l.title from public.approvers a where public.can_moderate(l.id) and a.user_id=auth.uid();
 -- Evaluate the recipient list explicitly (can_moderate uses the caller's identity).
 insert into public.notifications(owner_id,kind,listing_id,message)
 select a.user_id,'report_received',l.id,l.title from public.approvers a where a.is_active and a.user_id<>l.owner_id and a.user_id<>auth.uid() and (cardinality(a.categories)=0 or l.category=any(a.categories));
 return v;
end; $$;
revoke all on function public.submit_report(uuid,text,text) from public,anon,authenticated;
grant execute on function public.submit_report(uuid,text,text) to authenticated;

create function public.my_reports() returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(r)||jsonb_build_object('title',l.title,'history',coalesce((select jsonb_agg(jsonb_build_object('status',h.status,'note',h.note,'created_at',h.created_at) order by h.created_at) from public.report_history h where h.report_id=r.id),'[]'::jsonb)) order by r.created_at desc),'[]'::jsonb) from public.problem_reports r join public.listings l on l.id=r.listing_id where r.reporter_id=auth.uid();
$$;
create function public.report_queue() returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(r)||jsonb_build_object('title',l.title,'category',l.category,'listing',to_jsonb(l),'listing_visible',l.is_published and l.expires_at>now(),'history',coalesce((select jsonb_agg(to_jsonb(h) order by h.created_at) from public.report_history h where h.report_id=r.id),'[]'::jsonb)) order by r.created_at),'[]'::jsonb) from public.problem_reports r join public.listings l on l.id=r.listing_id where public.can_moderate(l.id);
$$;
create function public.resolve_report(p_report uuid,p_status text,p_resolution text,p_hide boolean default false) returns void language plpgsql security definer set search_path='' as $$
declare r public.problem_reports; l public.listings;
begin
 select * into r from public.problem_reports where id=p_report for update;
 if not found or not public.can_moderate(r.listing_id) then raise exception 'Moderator access required' using errcode='42501'; end if;
 if r.status in ('resolved','dismissed') then raise exception 'This report is already closed'; end if;
 if p_status not in ('investigating','resolved','dismissed') or length(trim(coalesce(p_resolution,''))) not between 5 and 1000 or (p_hide and p_status<>'resolved') then raise exception 'Provide a valid status and resolution'; end if;
 update public.problem_reports set status=p_status,resolution=trim(p_resolution),moderator_id=auth.uid(),updated_at=now() where id=r.id;
 insert into public.report_history(report_id,actor_id,status,note) values(r.id,auth.uid(),p_status,trim(p_resolution));
 if p_hide then
  select * into l from public.listings where id=r.listing_id for update;
  update public.listings set is_published=false where id=l.id;
  insert into public.audit_log(request_id,actor_id,action,detail) values(l.request_id,auth.uid(),'withdrawn',jsonb_build_object('report_id',r.id,'reason',p_resolution));
 end if;
 insert into public.notifications(owner_id,kind,listing_id,message) values(r.reporter_id,'report_update',r.listing_id,p_resolution);
end; $$;
revoke all on function public.my_reports(),public.report_queue(),public.resolve_report(uuid,text,text,boolean) from public,anon,authenticated;
grant execute on function public.my_reports(),public.report_queue(),public.resolve_report(uuid,text,text,boolean) to authenticated;

create function public.contributor_dashboard() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('listings',coalesce((select jsonb_agg(to_jsonb(l)||jsonb_build_object('pending_revision',(select id from public.requests r where r.supersedes_listing_id=l.id and r.status in ('pending','changes_requested') limit 1),'superseded_by',(select l2.id from public.listings l2 join public.requests r2 on r2.id=l2.request_id where r2.supersedes_listing_id=l.id order by l2.published_at desc limit 1)) order by l.expires_at) from public.listings l where l.owner_id=auth.uid()),'[]'::jsonb),'reports',public.my_reports());
$$;
create function public.moderator_dashboard() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.is_staff() then raise exception 'Approver access required' using errcode='42501'; end if;
 return jsonb_build_object('pending',public.review_queue(),'reports',public.report_queue(),'expiring',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'title',l.title,'expires_at',l.expires_at)) from public.listings l where public.can_moderate(l.id) and l.is_published and l.expires_at between now() and now()+interval '7 days'),'[]'::jsonb));
end; $$;
revoke all on function public.contributor_dashboard(),public.moderator_dashboard() from public,anon,authenticated;
grant execute on function public.contributor_dashboard(),public.moderator_dashboard() to authenticated;

-- Optional existing notifier credentials can queue reminders without any user
-- visit. Visibility itself is enforced by RLS timestamps and needs no scheduler.
create table public.expiry_reminders(listing_id uuid primary key references public.listings(id),queued_at timestamptz not null default now());
alter table public.expiry_reminders enable row level security;
revoke all on public.expiry_reminders from public,anon,authenticated;
create function public.queue_expiry_notices(p_key text) returns integer language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 if not public.notifier_ok(p_key) then raise exception 'Not authorized' using errcode='42501'; end if;
 with added as(insert into public.expiry_reminders(listing_id) select id from public.listings where is_published and expires_at between now() and now()+interval '7 days' on conflict do nothing returning listing_id)
 insert into public.notifications(owner_id,kind,listing_id,message) select l.owner_id,'listing_expiring',l.id,l.title from added a join public.listings l on l.id=a.listing_id;
 get diagnostics n=row_count;return n;
end; $$;
revoke all on function public.queue_expiry_notices(text) from public,anon,authenticated;
grant execute on function public.queue_expiry_notices(text) to anon;
commit;
