-- BNMC Nearby 011: a sole approver can review their own listing submissions.
-- Records a change already applied to the live database on 2026-11-02 (run then as
-- "009_sole_approver.sql" from a chat session, before this repository existed).
-- Normally nobody is assigned their own submission. If no OTHER active approver
-- covers the category, the submitter's own approver account is assigned instead,
-- so nothing is left without a reviewer. With two or more approvers the usual
-- rule applies. Function only: it does not change approvers or requests.
-- Safe to run more than once. Hospital requests are unaffected: they still need
-- a different general approver (010).
create or replace function public.on_request_submitted() returns trigger language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
 insert into public.request_approvers(request_id, approver_id)
 select new.id, a.user_id from public.approvers a
 where a.is_active and a.user_id <> new.owner_id
   and (cardinality(a.categories) = 0 or new.category = any(a.categories));
 get diagnostics n = row_count;
 if n = 0 then
   insert into public.request_approvers(request_id, approver_id)
   select new.id, a.user_id from public.approvers a
   where a.is_active and a.user_id = new.owner_id
     and (cardinality(a.categories) = 0 or new.category = any(a.categories));
   get diagnostics n = row_count;
 end if;
 insert into public.audit_log(request_id, actor_id, action, revision, detail)
 values (new.id, new.owner_id, 'submitted', new.revision, jsonb_build_object('assigned', n));
 insert into public.notifications(owner_id, kind, request_id, message)
 select ra.approver_id, 'review_needed', new.id, new.title
 from public.request_approvers ra where ra.request_id = new.id;
 return new;
end; $$;
revoke all on function public.on_request_submitted() from public, anon, authenticated;

-- The same fallback when a contributor revises a pending request (009's revise_request
-- otherwise leaves a sole approver's own revised request with no reviewer).
create or replace function public.revise_request(p_request_id uuid,p jsonb) returns integer language plpgsql security definer set search_path='' as $$
declare r public.requests; v integer; n integer;
begin
 select * into r from public.requests where id=p_request_id for update;
 if not found or r.owner_id<>auth.uid() or auth.uid() is null then raise exception 'Request not found' using errcode='42501'; end if;
 if r.status not in ('pending','changes_requested') then raise exception 'This request can no longer be edited'; end if;
 v:=r.revision+1;
 update public.requests set title=p->>'title',category=p->>'category',listing_type=p->>'listing_type',price=(p->>'price')::numeric,unit=p->>'unit',address=p->>'address',lat=(p->>'lat')::double precision,lng=(p->>'lng')::double precision,facts=p->>'facts',description=p->>'description',contact=p->>'contact',event_at=nullif(p->>'event_at','')::timestamptz,details=coalesce(p->'details','{}'::jsonb),accessibility=coalesce(p->'accessibility','{}'::jsonb),event_end_at=nullif(p->>'event_end_at','')::timestamptz,revision=v,status='pending',submitted_at=now(),decided_at=null where id=r.id;
 delete from public.request_approvers where request_id=r.id;
 insert into public.request_approvers(request_id,approver_id) select r.id,a.user_id from public.approvers a where a.is_active and a.user_id<>r.owner_id and (cardinality(a.categories)=0 or p->>'category'=any(a.categories));
 get diagnostics n = row_count;
 if n = 0 then insert into public.request_approvers(request_id,approver_id) select r.id,a.user_id from public.approvers a where a.is_active and a.user_id=r.owner_id and (cardinality(a.categories)=0 or p->>'category'=any(a.categories)); end if;
 insert into public.audit_log(request_id,actor_id,action,revision) values(r.id,auth.uid(),'revised',v);
 insert into public.notifications(owner_id,kind,request_id,message) select ra.approver_id,'review_needed',r.id,p->>'title' from public.request_approvers ra where ra.request_id=r.id;
 return v;
end; $$;
revoke all on function public.revise_request(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.revise_request(uuid,jsonb) to authenticated;

