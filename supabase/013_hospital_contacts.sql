-- BNMC Nearby 013: appointed hospital contacts ("stewards").
-- Apply once after 012. A general BNMC approver appoints a person (who has signed in to
-- the site at least once) to look after a hospital's entrance and parking pins. The card
-- shows their name, title and organization only; never their email or account ID.
-- Their suggestions still go through the independent review queue (marked as coming from
-- the appointed contact). Adds a table and functions; changes no existing rows.
begin;
create table public.hospital_contacts(
 id uuid primary key default gen_random_uuid(),
 hospital_id uuid not null references public.hospitals(id),
 user_id uuid not null references auth.users(id),
 display_name text not null check(length(btrim(display_name)) between 1 and 100),
 title text not null default '' check(length(title)<=100),
 organization text not null default '' check(length(organization)<=120),
 is_active boolean not null default true,
 appointed_by uuid references auth.users(id),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(hospital_id,user_id)
);
alter table public.hospital_contacts enable row level security;
revoke all on public.hospital_contacts from public,anon,authenticated;
grant select on public.hospital_contacts to authenticated;
create policy hospital_contacts_private on public.hospital_contacts for select to authenticated using(user_id=auth.uid() or public.is_hospital_reviewer());

-- Public card information: name, title and organization of active contacts of published hospitals.
create function public.hospital_contact_cards() returns table(hospital_id uuid,display_name text,title text,organization text) language sql stable security definer set search_path='' as $$
 select c.hospital_id,c.display_name,c.title,c.organization from public.hospital_contacts c join public.hospitals h on h.id=c.hospital_id
 where c.is_active and h.is_published order by c.created_at;
$$;

create function public.appoint_hospital_contact(p_hospital uuid,p_email text,p_name text,p_title text,p_org text) returns uuid language plpgsql security definer set search_path='' as $$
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
 insert into public.notifications(owner_id,kind,message) values(u,'hospital_update','You are now the appointed contact for a hospital''s entrance and parking information. Open the hospital card to suggest updates.');
 return result;
end $$;

create function public.remove_hospital_contact(p_contact uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.is_hospital_reviewer() then raise exception 'General approver access required' using errcode='42501';end if;
 update public.hospital_contacts set is_active=false,updated_at=now() where id=p_contact;
 if not found then raise exception 'Contact not found';end if;
end $$;

revoke all on function public.hospital_contact_cards(),public.appoint_hospital_contact(uuid,text,text,text,text),public.remove_hospital_contact(uuid) from public,anon,authenticated;
grant execute on function public.hospital_contact_cards() to anon,authenticated;
grant execute on function public.appoint_hospital_contact(uuid,text,text,text,text),public.remove_hospital_contact(uuid) to authenticated;
commit;

-- Check: should return 0 rows and no error.
select * from public.hospital_contact_cards();
