-- BNMC Nearby: manage people and roles in one place.
-- 1. Edit the list below.  2. Run the whole file in Supabase → SQL Editor.  3. Read the table at the end.
-- Safe to run again: it creates missing accounts, sets roles to match the list, and never deletes accounts.
-- Works before and after migration 016 (finds BNMC's tables in bnmc or public).
--
-- Roles
--   admin        General approver: approves everything (listings, hospitals, universities), manages people.
--   approver     Approves only the listed categories: housing, food, events, parking.
--   contact      Appointed contact for one building (hospital/university): their pin updates are labeled; still reviewed.
--   contributor  Account only: can post listings and suggest changes. (Removes any approver role.)
--   remove       Takes away approver and contact roles. The account stays; delete it in Authentication if needed.
--
-- "password" is used only when the account does not exist yet. Use a long temporary one, give it to the
-- person privately, and delete this query from the SQL Editor history afterwards.
do $$
declare
  people jsonb := '[
    {"email": "smarrazzo@bnmc.org",    "name": "Sam Marrazzo", "role": "admin"},
    {"email": "sarah.warner@bnmc.org", "name": "Sarah Warner", "role": "admin"}
  ]';
  -- More examples (copy inside the brackets above, with a comma between lines):
  --   {"email": "parking@bnmc.org", "name": "Parking Office", "role": "approver", "categories": ["parking"], "password": "a-long-temporary-password"}
  --   {"email": "pat.lee@kaleidahealth.org", "name": "Pat Lee", "role": "contact", "building": "Buffalo General", "title": "Facilities Manager", "organization": "Kaleida Health", "password": "a-long-temporary-password"}
  --   {"email": "someone.leaving@bnmc.org", "role": "remove"}
  s text := case when to_regclass('bnmc.approvers') is not null then 'bnmc' else 'public' end;
  p jsonb; v_id uuid; v_email text; v_name text; v_role text; v_cats text[]; v_building uuid; n int;
begin
  for p in select * from jsonb_array_elements(people) loop
    v_email := lower(btrim(p->>'email')); v_name := coalesce(nullif(btrim(p->>'name'),''), split_part(v_email,'@',1)); v_role := p->>'role';
    if v_role not in ('admin','approver','contact','contributor','remove') then raise exception 'Unknown role "%" for %', v_role, v_email; end if;
    v_cats := coalesce(array(select jsonb_array_elements_text(p->'categories')), '{}');
    if v_role = 'approver' and (cardinality(v_cats) = 0 or not v_cats <@ array['housing','food','events','parking']) then
      raise exception 'Approver % needs categories from: housing, food, events, parking', v_email; end if;

    -- Account
    select id into v_id from auth.users where lower(email) = v_email;
    if v_id is null and v_role <> 'remove' then
      if coalesce(length(p->>'password'),0) < 12 or p->>'password' = 'a-long-temporary-password' then
        raise exception '% has no account yet: give a temporary "password" of at least 12 characters', v_email; end if;
      v_id := gen_random_uuid();
      insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
        raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change)
      values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
        extensions.crypt(p->>'password', extensions.gen_salt('bf')), now(),
        '{"provider":"email","providers":["email"]}', jsonb_build_object('name', v_name), now(), now(), '', '', '', '');
      insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
      values (gen_random_uuid(), v_id, v_id::text, jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true), 'email', now(), now(), now());
    end if;
    continue when v_id is null;

    -- Approver role
    if v_role in ('admin','approver') then
      execute format('insert into %I.approvers(user_id,display_name,categories,is_active) values($1,$2,$3,true)
        on conflict(user_id) do update set display_name=excluded.display_name,categories=excluded.categories,is_active=true', s)
        using v_id, v_name, case when v_role='admin' then '{}'::text[] else v_cats end;
      execute format('insert into %I.request_approvers(request_id,approver_id) select r.id,$1 from %I.requests r
        where r.status in (''pending'',''changes_requested'') and r.owner_id<>$1 and (cardinality($2::text[])=0 or r.category=any($2::text[])) on conflict do nothing', s, s)
        using v_id, case when v_role='admin' then '{}'::text[] else v_cats end;
    elsif v_role in ('contributor','remove','contact') then
      execute format('update %I.approvers set is_active=false where user_id=$1', s) using v_id;
    end if;

    -- Building contact
    if v_role = 'contact' then
      execute format('select id from %I.hospitals where data->>''name'' ilike $1 order by length(data->>''name'') limit 1', s)
        into v_building using '%'||(p->>'building')||'%';
      if v_building is null then raise exception 'No approved building matches "%" for %', p->>'building', v_email; end if;
      execute format('insert into %I.hospital_contacts(hospital_id,user_id,display_name,title,organization) values($1,$2,$3,$4,$5)
        on conflict(hospital_id,user_id) do update set display_name=excluded.display_name,title=excluded.title,organization=excluded.organization,is_active=true,updated_at=now()', s)
        using v_building, v_id, v_name, coalesce(p->>'title',''), coalesce(p->>'organization','');
    elsif v_role = 'remove' then
      execute format('update %I.hospital_contacts set is_active=false,updated_at=now() where user_id=$1', s) using v_id;
    end if;

    execute format('insert into %I.role_audit(actor_id,subject_id,action,detail) values(null,$1,''approver_changed'',$2)', s)
      using v_id, jsonb_build_object('via','manage-people.sql','role',v_role,'categories',v_cats,'building',p->>'building');
  end loop;

  -- Never leave the site without an administrator (undoes everything above if so).
  execute format('select count(*) from %I.approvers where is_active and cardinality(categories)=0', s) into n;
  if n = 0 then raise exception 'This list leaves no active admin. Nothing was changed.'; end if;
end $$;

-- Everyone with a BNMC role, plus accounts without one.
select x.email, x.role, x.reviews, x.building from xmltable('/table/row' passing query_to_xml(format($q$
  select u.email,
    case when a.is_active and cardinality(a.categories)=0 then 'admin' when a.is_active then 'approver'
         when c.user_id is not null then 'contact' else 'contributor' end as role,
    case when a.is_active then coalesce(nullif(array_to_string(a.categories, ', '),''), 'everything') else '' end as reviews,
    coalesce(string_agg(h.data->>'name', '; '),'') as building
  from auth.users u
  left join %1$I.approvers a on a.user_id=u.id
  left join %1$I.hospital_contacts c on c.user_id=u.id and c.is_active
  left join %1$I.hospitals h on h.id=c.hospital_id
  group by u.email, a.is_active, a.categories, c.user_id order by 2, 1 $q$,
  case when to_regclass('bnmc.approvers') is not null then 'bnmc' else 'public' end), false, false, '')
  columns email text, role text, reviews text, building text) x;
