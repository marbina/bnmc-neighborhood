-- BNMC Nearby 014: manage roles in the app, and anchor institutions beside hospitals.
-- Apply once after 013.
--  * People & roles: general approvers (active, all categories) can list approvers and
--    appointed contacts, add or change approvers by sign-in email, and deactivate them.
--    The last active general approver cannot be removed or narrowed. Every change is
--    written to an append-only role_audit table.
--  * Anchor institutions: hospital records gain an optional "kind" (hospital, university,
--    research, other). Records without a kind stay hospitals. Universities and institutes
--    use the same pins, access points, appointed contacts and independent review.
--  * Two private drafts for review: UB Jacobs School of Medicine and Hauptman-Woodward.
begin;
-- ---------------------------------------------------------------- roles
create table public.role_audit(
 id uuid primary key default gen_random_uuid(), actor_id uuid references auth.users(id), subject_id uuid references auth.users(id),
 action text not null, detail jsonb not null default '{}', created_at timestamptz not null default now()
);
alter table public.role_audit enable row level security;
revoke all on public.role_audit from public,anon,authenticated;
grant select on public.role_audit to authenticated;
create policy role_audit_admins on public.role_audit for select to authenticated using(public.is_hospital_reviewer());
create function public.role_audit_immutable() returns trigger language plpgsql set search_path='' as $$begin raise exception 'Role audit records are append-only';end $$;
create trigger role_audit_append_only before update or delete on public.role_audit for each row execute function public.role_audit_immutable();

-- Everyone with a role, for general approvers only (includes sign-in emails).
create function public.people_and_roles() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.is_hospital_reviewer() then raise exception 'General approver access required' using errcode='42501';end if;
 return jsonb_build_object(
  'approvers',coalesce((select jsonb_agg(jsonb_build_object('user_id',a.user_id,'email',u.email,'display_name',a.display_name,'categories',a.categories,'is_active',a.is_active,'created_at',a.created_at,'is_me',a.user_id=auth.uid()) order by a.is_active desc,a.display_name) from public.approvers a join auth.users u on u.id=a.user_id),'[]'::jsonb),
  'contacts',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'hospital_id',c.hospital_id,'hospital',h.data->>'name','email',u.email,'display_name',c.display_name,'title',c.title,'organization',c.organization) order by h.data->>'name') from public.hospital_contacts c join public.hospitals h on h.id=c.hospital_id join auth.users u on u.id=c.user_id where c.is_active),'[]'::jsonb),
  'recent',coalesce((select jsonb_agg(x order by x.created_at desc) from (select r.action,r.detail,r.created_at,(select display_name from public.approvers where user_id=r.actor_id) as actor from public.role_audit r order by r.created_at desc limit 20) x),'[]'::jsonb));
end $$;

-- Add or change an approver. Empty categories = general approver (all categories,
-- hospitals and anchors, and this screen). New approvers are assigned matching pending requests.
create function public.set_approver(p_email text,p_name text,p_categories text[],p_active boolean) returns uuid language plpgsql security definer set search_path='' as $$
declare u uuid; before public.approvers; generals integer;
begin
 if not public.is_hospital_reviewer() then raise exception 'General approver access required' using errcode='42501';end if;
 if p_name is null or length(btrim(p_name)) not between 1 and 100 then raise exception 'Enter a display name of up to 100 characters';end if;
 if p_categories is null or not (p_categories <@ array['housing','food','events','parking']) then raise exception 'Choose housing, food, events or parking, or none for a general approver';end if;
 if p_active is null then raise exception 'Choose active or inactive';end if;
 select id into u from auth.users where lower(email)=lower(btrim(p_email));
 if u is null then raise exception 'No account uses that email. Ask the person to sign in to the site once, then try again.';end if;
 perform pg_advisory_xact_lock(hashtext('bnmc-roles'));
 select * into before from public.approvers where user_id=u;
 select count(*) into generals from public.approvers where is_active and cardinality(categories)=0 and user_id<>u;
 if generals=0 and (not p_active or cardinality(p_categories)>0) then raise exception 'Keep at least one active general approver. Add another general approver first.';end if;
 insert into public.approvers(user_id,display_name,categories,is_active) values(u,btrim(p_name),(select coalesce(array_agg(distinct c order by c),'{}') from unnest(p_categories) c),p_active)
 on conflict(user_id) do update set display_name=excluded.display_name,categories=excluded.categories,is_active=excluded.is_active;
 if p_active then
  insert into public.notifications(owner_id,kind,request_id,message)
  select u,'review_needed',r.id,r.title from public.requests r
  where r.status in ('pending','changes_requested') and r.owner_id<>u and (cardinality(p_categories)=0 or r.category=any(p_categories))
    and not exists(select 1 from public.request_approvers ra where ra.request_id=r.id and ra.approver_id=u);
  insert into public.request_approvers(request_id,approver_id)
  select r.id,u from public.requests r
  where r.status in ('pending','changes_requested') and r.owner_id<>u and (cardinality(p_categories)=0 or r.category=any(p_categories))
  on conflict do nothing;
 end if;
 insert into public.role_audit(actor_id,subject_id,action,detail) values(auth.uid(),u,case when before.user_id is null then 'approver_added' else 'approver_changed' end,
  jsonb_build_object('name',btrim(p_name),'categories',p_categories,'active',p_active,'previous',case when before.user_id is null then null else jsonb_build_object('name',before.display_name,'categories',before.categories,'active',before.is_active) end));
 return u;
end $$;

-- Record contact appointments and removals in the role audit as well.
create or replace function public.appoint_hospital_contact(p_hospital uuid,p_email text,p_name text,p_title text,p_org text) returns uuid language plpgsql security definer set search_path='' as $$
declare u uuid; result uuid;
begin
 if not public.is_hospital_reviewer() then raise exception 'General approver access required' using errcode='42501';end if;
 if not exists(select 1 from public.hospitals where id=p_hospital) then raise exception 'Hospital not found';end if;
 if p_name is null or length(btrim(p_name)) not between 1 and 100 or length(coalesce(p_title,''))>100 or length(coalesce(p_org,''))>120 then raise exception 'Provide a name (up to 100 characters), title and organization';end if;
 select id into u from auth.users where lower(email)=lower(btrim(p_email));
 if u is null then raise exception 'No account uses that email. Ask the person to sign in to the site once, then try again.';end if;
 insert into public.hospital_contacts(hospital_id,user_id,display_name,title,organization,appointed_by)
 values(p_hospital,u,btrim(p_name),btrim(coalesce(p_title,'')),btrim(coalesce(p_org,'')),auth.uid())
 on conflict(hospital_id,user_id) do update set display_name=excluded.display_name,title=excluded.title,organization=excluded.organization,is_active=true,appointed_by=auth.uid(),updated_at=now()
 returning id into result;
 insert into public.notifications(owner_id,kind,message) values(u,'hospital_update','You are now the appointed contact for a building''s entrance and parking information. Open its card to suggest updates.');
 insert into public.role_audit(actor_id,subject_id,action,detail) values(auth.uid(),u,'contact_appointed',jsonb_build_object('hospital_id',p_hospital,'name',btrim(p_name)));
 return result;
end $$;
create or replace function public.remove_hospital_contact(p_contact uuid) returns void language plpgsql security definer set search_path='' as $$
declare c public.hospital_contacts;
begin
 if not public.is_hospital_reviewer() then raise exception 'General approver access required' using errcode='42501';end if;
 update public.hospital_contacts set is_active=false,updated_at=now() where id=p_contact returning * into c;
 if not found then raise exception 'Contact not found';end if;
 insert into public.role_audit(actor_id,subject_id,action,detail) values(auth.uid(),c.user_id,'contact_removed',jsonb_build_object('hospital_id',c.hospital_id,'name',c.display_name));
end $$;
revoke all on function public.people_and_roles(),public.set_approver(text,text,text[],boolean),public.role_audit_immutable(),public.appoint_hospital_contact(uuid,text,text,text,text),public.remove_hospital_contact(uuid) from public,anon,authenticated;
grant execute on function public.people_and_roles(),public.set_approver(text,text,text[],boolean),public.appoint_hospital_contact(uuid,text,text,text,text),public.remove_hospital_contact(uuid) to authenticated;

-- ---------------------------------------------------------------- anchors
-- 012's rules plus an optional "kind".
create or replace function public.valid_hospital_data(p jsonb) returns boolean language plpgsql immutable set search_path='' as $$
declare k text; a jsonb;
begin
 if p is null or jsonb_typeof(p)<>'object' or length(p::text)>14000 then return false; end if;
 if exists(select 1 from jsonb_object_keys(p) t(k) where t.k not in ('name','aliases','address','website','source_url','phone','lat','lng','entrance_notes','parking_notes','accessibility','access_points','kind')) then return false; end if;
 if p ? 'kind' and (jsonb_typeof(p->'kind')<>'string' or p->>'kind' not in ('hospital','university','research','other')) then return false; end if;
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
 if not public.valid_hospital_access_points(p->'access_points') then return false; end if;
 return coalesce(public.valid_accessibility(p->'accessibility'),false);
exception when others then return false;
end $$;
revoke all on function public.valid_hospital_data(jsonb) from public,anon,authenticated;
grant execute on function public.valid_hospital_data(jsonb) to anon,authenticated;

-- Private drafts. The pin comes from the campus building list when it has a match, otherwise
-- an approximate point: check it on the map before approving, or reject and correct it.
insert into public.hospital_requests(action,payload,note)
select 'upsert',jsonb_build_object('kind',d.kind,'name',d.name,'aliases',d.aliases,'address',d.address,'website',d.website,'source_url',d.source_url,'phone','',
  'lat',coalesce((select r.lat from public.reference_places r where r.name ilike d.pattern order by r.name limit 1),d.lat),
  'lng',coalesce((select r.lng from public.reference_places r where r.name ilike d.pattern order by r.name limit 1),d.lng),
  'entrance_notes','','parking_notes','','accessibility','{}'::jsonb),
 'Draft anchor institution prepared 2026-11-30. Check the official source, and drag or correct the map pin (from the campus building list when matched, otherwise approximate) before approving.'
from (values
 ('university','University at Buffalo Jacobs School of Medicine and Biomedical Sciences',jsonb_build_array('Jacobs School of Medicine','UB Medical School','UB Jacobs'),'955 Main Street, Buffalo, NY','https://medicine.buffalo.edu/','https://medicine.buffalo.edu/about/our_campuses.html','%Jacobs School%',42.89955::double precision,-78.87040::double precision),
 ('research','Hauptman-Woodward Medical Research Institute',jsonb_build_array('HWI','Hauptman-Woodward'),'700 Ellicott Street, Buffalo, NY','https://www.buffalo.edu/hwi/about-us/our-history.html','https://www.buffalo.edu/news/releases/2024/05/ub-hwi.html','%Hauptman%',42.89770::double precision,-78.86800::double precision)
) d(kind,name,aliases,address,website,source_url,pattern,lat,lng)
where not exists(select 1 from public.hospitals h where lower(h.data->>'name')=lower(d.name))
  and not exists(select 1 from public.hospital_requests q where q.status='pending' and lower(q.payload->>'name')=lower(d.name));
commit;

-- Check: general approvers (should include you) and the two new drafts.
select display_name, categories, is_active from public.approvers where is_active order by display_name;
select payload->>'name' as draft, payload->>'kind' as kind, payload->>'lat' as lat, payload->>'lng' as lng from public.hospital_requests where status='pending' and payload ? 'kind';
