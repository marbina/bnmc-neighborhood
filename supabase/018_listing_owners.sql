-- BNMC Nearby 018: business owners claim their listing and keep hours, photo, website and phone current.
-- Apply once after 017. Everything lives in the bnmc schema; nothing in public changes.
--
--  1. Claim: a signed-in person asks to manage a published listing (name, role, business phone and how
--     staff can confirm it). An approver for that category (or a general approver) checks it and
--     approves or rejects. Nobody reviews their own claim.
--  2. Updates: an approved owner proposes new hours, photo link, website or phone. An approver checks
--     and approves; only then is the public listing changed. Every decision is logged.
--  3. Public: listings show "Owner-managed" (no personal details). General approvers can revoke an owner.
begin;
create table bnmc.listing_claims(
 id uuid primary key default gen_random_uuid(),
 listing_id uuid not null references bnmc.listings(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 contact_name text not null check(length(btrim(contact_name)) between 1 and 100),
 role_title text not null default '' check(length(role_title)<=100),
 business_phone text not null default '' check(length(business_phone)<=40),
 evidence text not null check(length(btrim(evidence)) between 10 and 1000),
 status text not null default 'pending' check(status in ('pending','approved','rejected','revoked')),
 decided_by uuid references auth.users(id), decided_at timestamptz,
 decision_note text check(length(decision_note)<=1000),
 created_at timestamptz not null default now()
);
create unique index listing_claims_one_open on bnmc.listing_claims(listing_id,user_id) where status in ('pending','approved');
create table bnmc.listing_owner_updates(
 id uuid primary key default gen_random_uuid(),
 listing_id uuid not null references bnmc.listings(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 changes jsonb not null check(jsonb_typeof(changes)='object' and length(changes::text)<=2000),
 status text not null default 'pending' check(status in ('pending','approved','rejected')),
 decided_by uuid references auth.users(id), decided_at timestamptz,
 decision_note text check(length(decision_note)<=1000),
 created_at timestamptz not null default now()
);
create unique index listing_owner_updates_one_pending on bnmc.listing_owner_updates(listing_id,user_id) where status='pending';
alter table bnmc.listing_claims enable row level security;
alter table bnmc.listing_owner_updates enable row level security;
revoke all on bnmc.listing_claims, bnmc.listing_owner_updates from public, anon, authenticated;
grant select on bnmc.listing_claims, bnmc.listing_owner_updates to authenticated;

alter table bnmc.notifications drop constraint notifications_kind_check;
alter table bnmc.notifications add constraint notifications_kind_check check(kind in ('review_needed','changes_requested','rejected','published','search_match','parking_signup','report_received','report_update','listing_expiring','hospital_review','hospital_update','owner_review','owner_decision'));

-- Who may decide: an active approver for the listing's category, or a general approver.
create function bnmc.can_review_category(p_category text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from bnmc.approvers a where a.user_id=auth.uid() and a.is_active and (cardinality(a.categories)=0 or p_category=any(a.categories)));
$$;
create function bnmc.is_listing_owner(p_listing uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from bnmc.listing_claims c where c.listing_id=p_listing and c.user_id=auth.uid() and c.status='approved');
$$;
create policy listing_claims_visible on bnmc.listing_claims for select to authenticated
 using (user_id=auth.uid() or bnmc.can_review_category((select l.category from bnmc.listings l where l.id=listing_id)));
create policy owner_updates_visible on bnmc.listing_owner_updates for select to authenticated
 using (user_id=auth.uid() or bnmc.can_review_category((select l.category from bnmc.listings l where l.id=listing_id)));

-- Only these fields, in these shapes, can be proposed by an owner.
create function bnmc.valid_owner_changes(p jsonb) returns boolean language plpgsql immutable set search_path='' as $$
begin
 if p is null or jsonb_typeof(p)<>'object' or p='{}'::jsonb then return false; end if;
 if exists(select 1 from jsonb_object_keys(p) k where k not in ('hours','website','phone','image_url')) then return false; end if;
 if p ? 'hours' and (jsonb_typeof(p->'hours')<>'string' or length(p->>'hours')>120) then return false; end if;
 if p ? 'phone' and (jsonb_typeof(p->'phone')<>'string' or (p->>'phone'<>'' and p->>'phone' !~ '^[+0-9(). xX-]{5,40}$')) then return false; end if;
 if p ? 'website' and (jsonb_typeof(p->'website')<>'string' or (p->>'website'<>'' and (length(p->>'website')>500 or p->>'website' !~ '^https://[^/@[:space:]]+([/:?#][^[:space:]]*)?$'))) then return false; end if;
 if p ? 'image_url' and (jsonb_typeof(p->'image_url')<>'string' or (p->>'image_url'<>'' and (length(p->>'image_url')>500 or p->>'image_url' !~ '^https://[^[:space:]]+$' or p->>'image_url' ~* '\.svg(\?|#|$)'))) then return false; end if;
 return true;
exception when others then return false;
end $$;
alter table bnmc.listing_owner_updates add constraint owner_changes_valid check(bnmc.valid_owner_changes(changes));

create function bnmc.submit_listing_claim(p_listing uuid,p_name text,p_title text,p_phone text,p_evidence text) returns uuid language plpgsql security definer set search_path='' as $$
declare l bnmc.listings; v uuid;
begin
 if auth.uid() is null then raise exception 'Sign in to claim a listing' using errcode='42501'; end if;
 select * into l from bnmc.listings where id=p_listing and is_published;
 if not found then raise exception 'Listing not found'; end if;
 if exists(select 1 from bnmc.listing_claims where listing_id=p_listing and user_id=auth.uid() and status in ('pending','approved')) then raise exception 'You already have a claim for this listing'; end if;
 if coalesce(p_phone,'')<>'' and p_phone !~ '^[+0-9(). xX-]{5,40}$' then raise exception 'Enter a valid business phone number'; end if;
 insert into bnmc.listing_claims(listing_id,user_id,contact_name,role_title,business_phone,evidence)
 values(p_listing,auth.uid(),btrim(p_name),btrim(coalesce(p_title,'')),btrim(coalesce(p_phone,'')),btrim(p_evidence)) returning id into v;
 insert into bnmc.notifications(owner_id,kind,listing_id,message)
 select a.user_id,'owner_review',l.id,'Ownership claim: '||l.title from bnmc.approvers a
 where a.is_active and a.user_id<>auth.uid() and (cardinality(a.categories)=0 or l.category=any(a.categories));
 return v;
end $$;

create function bnmc.review_listing_claim(p_claim uuid,p_decision text,p_note text) returns text language plpgsql security definer set search_path='' as $$
declare c bnmc.listing_claims; l bnmc.listings;
begin
 select * into c from bnmc.listing_claims where id=p_claim for update;
 if not found then raise exception 'Claim not found'; end if;
 select * into l from bnmc.listings where id=c.listing_id;
 if not bnmc.can_review_category(l.category) then raise exception 'Approver access required' using errcode='42501'; end if;
 if c.user_id=auth.uid() then raise exception 'Another approver must review your own claim' using errcode='42501'; end if;
 if p_decision='revoke' then
  if c.status<>'approved' or not bnmc.is_hospital_reviewer() then raise exception 'Only a general approver can revoke an approved owner'; end if;
 elsif c.status<>'pending' then raise exception 'This claim has already been decided';
 elsif p_decision not in ('approve','reject') then raise exception 'Choose approve or reject'; end if;
 if p_decision<>'approve' and length(btrim(coalesce(p_note,'')))=0 then raise exception 'Add a note explaining the decision'; end if;
 update bnmc.listing_claims set status=case p_decision when 'approve' then 'approved' when 'reject' then 'rejected' else 'revoked' end,
  decided_by=auth.uid(),decided_at=now(),decision_note=nullif(btrim(coalesce(p_note,'')),'') where id=c.id;
 insert into bnmc.notifications(owner_id,kind,listing_id,message) values(c.user_id,'owner_decision',l.id,
  case p_decision when 'approve' then 'You can now manage '||l.title||': hours, photo, website and phone.' when 'reject' then 'Your claim for '||l.title||' was not approved: '||btrim(p_note) else 'You no longer manage '||l.title||': '||btrim(p_note) end);
 insert into bnmc.role_audit(actor_id,subject_id,action,detail) values(auth.uid(),c.user_id,'owner_'||p_decision,jsonb_build_object('listing_id',l.id,'title',l.title,'note',p_note));
 return p_decision;
end $$;

create function bnmc.submit_owner_update(p_listing uuid,p_changes jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare l bnmc.listings; v uuid;
begin
 if not bnmc.is_listing_owner(p_listing) then raise exception 'Only the approved owner can update this listing' using errcode='42501'; end if;
 if not bnmc.valid_owner_changes(p_changes) then raise exception 'Check the hours, website, phone or photo link'; end if;
 select * into l from bnmc.listings where id=p_listing;
 delete from bnmc.listing_owner_updates where listing_id=p_listing and user_id=auth.uid() and status='pending';
 insert into bnmc.listing_owner_updates(listing_id,user_id,changes) values(p_listing,auth.uid(),p_changes) returning id into v;
 insert into bnmc.notifications(owner_id,kind,listing_id,message)
 select a.user_id,'owner_review',l.id,'Owner update: '||l.title from bnmc.approvers a
 where a.is_active and a.user_id<>auth.uid() and (cardinality(a.categories)=0 or l.category=any(a.categories));
 return v;
end $$;

create function bnmc.review_owner_update(p_update uuid,p_decision text,p_note text) returns text language plpgsql security definer set search_path='' as $$
declare u bnmc.listing_owner_updates; l bnmc.listings; ch jsonb;
begin
 select * into u from bnmc.listing_owner_updates where id=p_update for update;
 if not found or u.status<>'pending' then raise exception 'This update has already been decided'; end if;
 select * into l from bnmc.listings where id=u.listing_id for update;
 if not bnmc.can_review_category(l.category) then raise exception 'Approver access required' using errcode='42501'; end if;
 if u.user_id=auth.uid() then raise exception 'Another approver must review your own update' using errcode='42501'; end if;
 if p_decision not in ('approve','reject') then raise exception 'Choose approve or reject'; end if;
 if p_decision='reject' and length(btrim(coalesce(p_note,'')))=0 then raise exception 'Add a note explaining the decision'; end if;
 if p_decision='approve' then
  if not exists(select 1 from bnmc.listing_claims where listing_id=l.id and user_id=u.user_id and status='approved') then raise exception 'This person no longer manages the listing'; end if;
  ch:=u.changes;
  update bnmc.listings set
   details=details||(select coalesce(jsonb_object_agg(k,ch->k),'{}'::jsonb) from unnest(array['hours','website','phone']) k where ch ? k),
   image=case when ch ? 'image_url' then coalesce(nullif(ch->>'image_url',''),'/placeholder.svg') else image end,
   image_mode=case when ch ? 'image_url' then case when ch->>'image_url'='' then 'auto' else 'custom' end else image_mode end,
   updated_at=now(),last_confirmed_at=now()
  where id=l.id;
 end if;
 update bnmc.listing_owner_updates set status=case p_decision when 'approve' then 'approved' else 'rejected' end,decided_by=auth.uid(),decided_at=now(),decision_note=nullif(btrim(coalesce(p_note,'')),'') where id=u.id;
 insert into bnmc.notifications(owner_id,kind,listing_id,message) values(u.user_id,'owner_decision',l.id,
  case p_decision when 'approve' then 'Your update to '||l.title||' is live.' else 'Your update to '||l.title||' was not approved: '||btrim(p_note) end);
 insert into bnmc.role_audit(actor_id,subject_id,action,detail) values(auth.uid(),u.user_id,'owner_update_'||p_decision,jsonb_build_object('listing_id',l.id,'title',l.title,'changes',u.changes));
 return p_decision;
end $$;

-- Reviewer queue: pending claims and updates the caller may decide (with the claimant's sign-in email,
-- so staff can confirm who they are).
create function bnmc.owner_review_queue() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object(
  'claims',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'listing_id',l.id,'title',l.title,'category',l.category,'address',l.address,'contact_name',c.contact_name,'role_title',c.role_title,'business_phone',c.business_phone,'evidence',c.evidence,'email',u.email,'created_at',c.created_at) order by c.created_at)
   from bnmc.listing_claims c join bnmc.listings l on l.id=c.listing_id join auth.users u on u.id=c.user_id
   where c.status='pending' and c.user_id<>auth.uid() and bnmc.can_review_category(l.category)),'[]'::jsonb),
  'updates',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'listing_id',l.id,'title',l.title,'category',l.category,'changes',o.changes,
     'current',jsonb_build_object('hours',l.details->>'hours','website',l.details->>'website','phone',l.details->>'phone','image_url',case when l.image_mode='custom' then l.image end),
     'contact_name',(select c.contact_name from bnmc.listing_claims c where c.listing_id=l.id and c.user_id=o.user_id and c.status='approved' limit 1),'created_at',o.created_at) order by o.created_at)
   from bnmc.listing_owner_updates o join bnmc.listings l on l.id=o.listing_id
   where o.status='pending' and o.user_id<>auth.uid() and bnmc.can_review_category(l.category)),'[]'::jsonb),
  'owners',case when bnmc.is_hospital_reviewer() then coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'listing_id',l.id,'title',l.title,'contact_name',c.contact_name,'email',u.email,'since',c.decided_at) order by l.title)
   from bnmc.listing_claims c join bnmc.listings l on l.id=c.listing_id join auth.users u on u.id=c.user_id where c.status='approved'),'[]'::jsonb) else '[]'::jsonb end);
$$;

-- For the signed-in person: their claims and what they manage.
create function bnmc.my_listing_claims() returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'listing_id',l.id,'title',l.title,'status',c.status,'decision_note',c.decision_note,
   'current',jsonb_build_object('hours',l.details->>'hours','website',l.details->>'website','phone',l.details->>'phone','image_url',case when l.image_mode='custom' then l.image end),
   'pending_update',(select o.changes from bnmc.listing_owner_updates o where o.listing_id=l.id and o.user_id=c.user_id and o.status='pending')) order by c.created_at desc),'[]'::jsonb)
 from bnmc.listing_claims c join bnmc.listings l on l.id=c.listing_id where c.user_id=auth.uid();
$$;

-- Public: which listings are owner-managed (no personal details).
create function bnmc.owner_managed_listings() returns setof uuid language sql stable security definer set search_path='' as $$
 select distinct c.listing_id from bnmc.listing_claims c join bnmc.listings l on l.id=c.listing_id where c.status='approved' and l.is_published;
$$;

revoke all on function bnmc.can_review_category(text),bnmc.is_listing_owner(uuid),bnmc.valid_owner_changes(jsonb),bnmc.submit_listing_claim(uuid,text,text,text,text),bnmc.review_listing_claim(uuid,text,text),bnmc.submit_owner_update(uuid,jsonb),bnmc.review_owner_update(uuid,text,text),bnmc.owner_review_queue(),bnmc.my_listing_claims(),bnmc.owner_managed_listings() from public,anon,authenticated;
grant execute on function bnmc.can_review_category(text),bnmc.is_listing_owner(uuid),bnmc.valid_owner_changes(jsonb),bnmc.submit_listing_claim(uuid,text,text,text,text),bnmc.review_listing_claim(uuid,text,text),bnmc.submit_owner_update(uuid,jsonb),bnmc.review_owner_update(uuid,text,text),bnmc.owner_review_queue(),bnmc.my_listing_claims() to authenticated;
grant execute on function bnmc.owner_managed_listings(),bnmc.valid_owner_changes(jsonb) to anon,authenticated;
commit;
notify pgrst, 'reload schema';

-- Check: should return 0 rows and no error.
select * from bnmc.owner_managed_listings();
