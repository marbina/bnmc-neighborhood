-- Apply ONCE after 009. Hospital drafts stay private until an independent
-- active general approver (categories = '{}') verifies and approves them.
begin;
create function public.valid_hospital_data(p jsonb) returns boolean language plpgsql immutable set search_path='' as $$
declare k text; a jsonb;
begin
 if p is null or jsonb_typeof(p)<>'object' or length(p::text)>7000 then return false; end if;
 if exists(select 1 from jsonb_object_keys(p) t(k) where t.k not in ('name','aliases','address','website','source_url','phone','lat','lng','entrance_notes','parking_notes','accessibility')) then return false; end if;
 foreach k in array array['name','address','website','source_url'] loop
  if jsonb_typeof(p->k) is distinct from 'string' or length(btrim(p->>k))=0 then return false; end if;
 end loop;
 if length(p->>'name')>120 or length(p->>'address')>200 then return false; end if;
 foreach k in array array['website','source_url'] loop
  if length(p->>k)>500 or p->>k !~ '^https://[^/@[:space:]]+([/:?#][^[:space:]]*)?$' or substring(p->>k from '^https://([^/?#]+)') like '%@%' then return false; end if;
 end loop;
 foreach k in array array['phone','entrance_notes','parking_notes'] loop
  if jsonb_typeof(p->k) is distinct from 'string' or length(p->>k)>(case when k='phone' then 40 else 500 end) then return false; end if;
 end loop;
 if p->>'phone'<>'' and p->>'phone' !~ '^[+0-9(). xX-]{5,40}$' then return false; end if;
 if jsonb_typeof(p->'lat') is distinct from 'number' or jsonb_typeof(p->'lng') is distinct from 'number' or not public.within_campus((p->>'lat')::double precision,(p->>'lng')::double precision) then return false; end if;
 if jsonb_typeof(p->'aliases') is distinct from 'array' or jsonb_array_length(p->'aliases')>10 then return false; end if;
 for a in select value from jsonb_array_elements(p->'aliases') loop
  if jsonb_typeof(a)<>'string' or length(btrim(a#>>'{}')) not between 1 and 120 then return false; end if;
 end loop;
 return coalesce(public.valid_accessibility(p->'accessibility'),false);
exception when others then return false;
end $$;
create function public.is_hospital_reviewer() returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.approvers where user_id=auth.uid() and is_active and cardinality(categories)=0);
$$;
revoke all on function public.is_hospital_reviewer() from public,anon,authenticated;
grant execute on function public.is_hospital_reviewer() to authenticated;

create table public.hospitals(
 id uuid primary key default gen_random_uuid(), data jsonb not null check(public.valid_hospital_data(data)),
 revision integer not null default 1 check(revision>0), is_published boolean not null default false,
 last_verified_at timestamptz, updated_at timestamptz not null default now(),
 check(not is_published or last_verified_at is not null)
);
create unique index hospitals_unique_name_address on public.hospitals(lower(btrim(data->>'name')),lower(btrim(data->>'address')));
alter table public.hospitals enable row level security;
revoke all on public.hospitals from public,anon,authenticated;
grant select on public.hospitals to anon,authenticated;
create policy hospitals_public on public.hospitals for select to anon,authenticated using(is_published);
create policy hospitals_staff on public.hospitals for select to authenticated using(public.is_hospital_reviewer());

create table public.hospital_requests(
 id uuid primary key default gen_random_uuid(), hospital_id uuid references public.hospitals(id),
 author_id uuid references auth.users(id), action text not null check(action in ('upsert','unpublish','report')),
 expected_revision integer not null default 0 check(expected_revision>=0), payload jsonb not null default '{}',
 note text not null check(length(note) between 10 and 1000), status text not null default 'pending' check(status in ('pending','approved','rejected')),
 reviewer_id uuid references auth.users(id), review_comment text, created_at timestamptz not null default now(), reviewed_at timestamptz,
 check((action='upsert' and public.valid_hospital_data(payload)) or (action in ('report','unpublish') and hospital_id is not null and payload='{}'::jsonb))
);
create index on public.hospital_requests(status,created_at);
alter table public.hospital_requests enable row level security;
revoke all on public.hospital_requests from public,anon,authenticated;
grant select on public.hospital_requests to authenticated;
create policy hospital_requests_private on public.hospital_requests for select to authenticated using(author_id=auth.uid() or public.is_hospital_reviewer());

create table public.hospital_audit(
 id uuid primary key default gen_random_uuid(), request_id uuid not null references public.hospital_requests(id),
 actor_id uuid references auth.users(id), action text not null, detail jsonb not null default '{}', created_at timestamptz not null default now()
);
alter table public.hospital_audit enable row level security;
revoke all on public.hospital_audit from public,anon,authenticated;
grant select on public.hospital_audit to authenticated;
create policy hospital_audit_private on public.hospital_audit for select to authenticated using(public.is_hospital_reviewer() or exists(select 1 from public.hospital_requests r where r.id=request_id and r.author_id=auth.uid()));
create function public.hospital_audit_immutable() returns trigger language plpgsql set search_path='' as $$begin raise exception 'Hospital audit records are append-only';end $$;
create trigger hospital_audit_append_only before update or delete on public.hospital_audit for each row execute function public.hospital_audit_immutable();

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check(kind in ('review_needed','changes_requested','rejected','published','search_match','parking_signup','report_received','report_update','listing_expiring','hospital_review','hospital_update'));

create function public.notify_hospital_request() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.hospital_audit(request_id,actor_id,action) values(new.id,new.author_id,'submitted');
 insert into public.notifications(owner_id,kind,message)
 select a.user_id,'hospital_review','Hospital directory request: '||coalesce(new.payload->>'name',new.action)
 from public.approvers a where a.is_active and cardinality(a.categories)=0 and a.user_id is distinct from new.author_id;
 return new;
end $$;
create trigger notify_hospital_request after insert on public.hospital_requests for each row execute function public.notify_hospital_request();

create function public.submit_hospital_request(p_hospital uuid,p_revision integer,p_action text,p_payload jsonb,p_note text) returns uuid language plpgsql security definer set search_path='' as $$
declare h public.hospitals; result uuid;
begin
 if auth.uid() is null then raise exception 'Sign in required' using errcode='42501';end if;
 if p_action is null or p_action not in ('upsert','unpublish','report') or p_revision is null or p_revision<0 or p_note is null or length(btrim(p_note)) not between 10 and 1000 then raise exception 'Invalid hospital request';end if;
 if p_action='upsert' then
  if not public.valid_hospital_data(p_payload) then raise exception 'Invalid hospital information';end if;
 elsif p_hospital is null or p_payload is distinct from '{}'::jsonb then raise exception 'Invalid hospital action';end if;
 perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||':hospital',0));
 if (select count(*) from public.hospital_requests where author_id=auth.uid() and created_at>now()-interval '1 day')>=10 then raise exception 'Hospital request limit reached';end if;
 if p_hospital is not null then
  select * into h from public.hospitals where id=p_hospital;
  if not found or (not h.is_published and not public.is_hospital_reviewer()) then raise exception 'Hospital not found' using errcode='42501';end if;
  if h.revision<>p_revision then raise exception 'Hospital changed. Reload before submitting.';end if;
  if exists(select 1 from public.hospital_requests where hospital_id=p_hospital and author_id=auth.uid() and status='pending' and action=p_action) then raise exception 'You already have a pending request of this type';end if;
 elsif p_revision<>0 then raise exception 'A new hospital must use revision zero';end if;
 insert into public.hospital_requests(hospital_id,author_id,action,expected_revision,payload,note) values(p_hospital,auth.uid(),p_action,p_revision,p_payload,btrim(p_note)) returning id into result;
 return result;
end $$;

create function public.review_hospital_request(p_request uuid,p_decision text,p_comment text,p_verified boolean) returns text language plpgsql security definer set search_path='' as $$
declare r public.hospital_requests; h public.hospitals;
begin
 if not public.is_hospital_reviewer() then raise exception 'General approver access required' using errcode='42501';end if;
 if p_decision is null or p_decision not in ('approve','reject') or p_comment is null or length(btrim(p_comment)) not between 10 and 1000 then raise exception 'Provide a valid review and explanation';end if;
 select * into r from public.hospital_requests where id=p_request for update;
 if not found or r.status<>'pending' then raise exception 'Request is no longer pending';end if;
 if r.author_id=auth.uid() then raise exception 'You cannot approve or reject your own hospital request' using errcode='42501';end if;
 if p_decision='approve' then
  if p_verified is distinct from true then raise exception 'Verify official sources before approving';end if;
  if r.action<>'report' and r.hospital_id is not null then
   select * into h from public.hospitals where id=r.hospital_id for update;
   if h.revision<>r.expected_revision then raise exception 'Hospital changed since this request. Reject it and request a fresh correction.';end if;
  end if;
  if r.action='upsert' then
   if r.hospital_id is null then
    insert into public.hospitals(data,is_published,last_verified_at) values(r.payload,true,now()) returning id into r.hospital_id;
   else update public.hospitals set data=r.payload,revision=revision+1,is_published=true,last_verified_at=now(),updated_at=now() where id=r.hospital_id;end if;
  elsif r.action='unpublish' then update public.hospitals set is_published=false,revision=revision+1,updated_at=now() where id=r.hospital_id;
  end if;
 end if;
 update public.hospital_requests set hospital_id=r.hospital_id,status=case when p_decision='approve' then 'approved' else 'rejected' end,reviewer_id=auth.uid(),review_comment=btrim(p_comment),reviewed_at=now() where id=r.id;
 insert into public.hospital_audit(request_id,actor_id,action,detail) values(r.id,auth.uid(),p_decision,jsonb_build_object('comment',btrim(p_comment),'verified',p_verified,'hospital_id',r.hospital_id,'previous_data',case when r.action<>'report' then h.data else null end));
 if r.author_id is not null then insert into public.notifications(owner_id,kind,message) values(r.author_id,'hospital_update','Hospital request '||case when p_decision='approve' then 'approved' else 'rejected' end||': '||btrim(p_comment));end if;
 return case when p_decision='approve' then 'approved' else 'rejected' end;
end $$;

create function public.hospital_request_queue(p_mine boolean default false) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or (not coalesce(p_mine,false) and not public.is_hospital_reviewer()) then raise exception 'Access denied' using errcode='42501';end if;
 return coalesce((select jsonb_agg(to_jsonb(x) order by case when not coalesce(p_mine,false) and x.status='pending' then 0 else 1 end,case when not coalesce(p_mine,false) then x.created_at end asc,x.created_at desc) from (
  select r.*,case when h.is_published or public.is_hospital_reviewer() then h.data end as current_data,case when h.is_published or public.is_hospital_reviewer() then h.revision end as current_revision from public.hospital_requests r left join public.hospitals h on h.id=r.hospital_id
  where case when coalesce(p_mine,false) then r.author_id=auth.uid() else true end order by case when not coalesce(p_mine,false) and r.status='pending' then 0 else 1 end,case when not coalesce(p_mine,false) then r.created_at end asc,r.created_at desc limit 300
 ) x),'[]'::jsonb);
end $$;
revoke all on function public.submit_hospital_request(uuid,integer,text,jsonb,text),public.review_hospital_request(uuid,text,text,boolean),public.hospital_request_queue(boolean),public.notify_hospital_request(),public.hospital_audit_immutable() from public,anon,authenticated;
grant execute on function public.submit_hospital_request(uuid,integer,text,jsonb,text),public.review_hospital_request(uuid,text,text,boolean),public.hospital_request_queue(boolean) to authenticated;
revoke all on function public.valid_hospital_data(jsonb) from public,anon,authenticated;
grant execute on function public.valid_hospital_data(jsonb) to anon,authenticated;

-- Consolidated DRAFTS from the existing campus coordinates and official sources.
-- These rows are not public; general approvers must check the source and map pin.
insert into public.hospital_requests(action,payload,note) values
('upsert','{"name":"Buffalo General Medical Center / Gates Vascular Institute","aliases":["Buffalo General","BGMC","Gates Vascular Institute","GVI"],"address":"100 High Street, Buffalo, NY","website":"https://www.buffalogeneral.org/","source_url":"https://www.buffalogeneral.org/","phone":"","lat":42.9012443,"lng":-78.8659624,"entrance_notes":"","parking_notes":"","accessibility":{}}','Consolidated draft. Check the official contact details and map location before publishing; this is a building pin, not a verified entrance.'),
('upsert','{"name":"Golisano Children’s Hospital of Buffalo","aliases":["Oishei","John R. Oishei Children’s Hospital","Children’s Hospital","OCH"],"address":"818 Ellicott Street, Buffalo, NY","website":"https://www.ochbuffalo.org/","source_url":"https://www.ochbuffalo.org/","phone":"","lat":42.9008327,"lng":-78.8677248,"entrance_notes":"","parking_notes":"","accessibility":{}}','Draft includes the former Oishei name as a search alias. Check the official contact details and map location before publishing.'),
('upsert','{"name":"Roswell Park Comprehensive Cancer Center","aliases":["Roswell Park","Roswell Park Cancer Institute"],"address":"Elm and Carlton Streets, Buffalo, NY","website":"https://www.roswellpark.org/","source_url":"https://www.roswellpark.org/contact","phone":"1-800-767-9355","lat":42.8985376,"lng":-78.8654997,"entrance_notes":"","parking_notes":"","accessibility":{}}','Draft from the official contact page and existing campus building pin. Verify details, entrance and accessibility before publishing.');
commit;
