-- BNMC Nearby 012: exact hospital access points ("last mile").
-- Apply once after 011. Adds an optional "access_points" list to hospital records:
-- main entrance, emergency department, drop-off, visitor parking, accessible
-- entrance or other, each with its own map pin (lat, lng) and level ("z": floor,
-- skybridge or parking level as short text). Points travel inside the existing
-- hospital record, so they use the existing request → independent general-approver
-- review → publish workflow, revision checks, audit trail and RLS unchanged.
-- Changes no rows. Existing records without access points stay valid.
begin;
create function public.valid_hospital_access_points(p jsonb) returns boolean language plpgsql immutable set search_path='' as $$
declare a jsonb; ids text[] := '{}';
begin
 if p is null then return true; end if;
 if jsonb_typeof(p)<>'array' or jsonb_array_length(p)>12 then return false; end if;
 for a in select value from jsonb_array_elements(p) loop
  if jsonb_typeof(a)<>'object' then return false; end if;
  if exists(select 1 from jsonb_object_keys(a) t(k) where t.k not in ('id','kind','name','lat','lng','level','notes')) then return false; end if;
  if jsonb_typeof(a->'id') is distinct from 'string' or a->>'id' !~ '^[a-z0-9-]{1,40}$' or a->>'id' = any(ids) then return false; end if;
  ids := ids || (a->>'id');
  if jsonb_typeof(a->'kind') is distinct from 'string' or a->>'kind' not in ('main_entrance','emergency','drop_off','visitor_parking','accessible_entrance','other') then return false; end if;
  if jsonb_typeof(a->'name') is distinct from 'string' or length(btrim(a->>'name')) not between 1 and 120 then return false; end if;
  if jsonb_typeof(a->'lat') is distinct from 'number' or jsonb_typeof(a->'lng') is distinct from 'number' or not public.within_campus((a->>'lat')::double precision,(a->>'lng')::double precision) then return false; end if;
  if a ? 'level' and (jsonb_typeof(a->'level')<>'string' or length(a->>'level')>20) then return false; end if;
  if a ? 'notes' and (jsonb_typeof(a->'notes')<>'string' or length(a->>'notes')>300) then return false; end if;
 end loop;
 return true;
exception when others then return false;
end $$;
revoke all on function public.valid_hospital_access_points(jsonb) from public,anon,authenticated;
grant execute on function public.valid_hospital_access_points(jsonb) to anon,authenticated;

-- Same rules as 010, plus the optional access_points key and a larger size limit.
create or replace function public.valid_hospital_data(p jsonb) returns boolean language plpgsql immutable set search_path='' as $$
declare k text; a jsonb;
begin
 if p is null or jsonb_typeof(p)<>'object' or length(p::text)>14000 then return false; end if;
 if exists(select 1 from jsonb_object_keys(p) t(k) where t.k not in ('name','aliases','address','website','source_url','phone','lat','lng','entrance_notes','parking_notes','accessibility','access_points')) then return false; end if;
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
commit;

-- Check: should return true.
select public.valid_hospital_data('{"name":"Check","aliases":[],"address":"1 Test St","website":"https://example.org/","source_url":"https://example.org/","phone":"","lat":42.9012,"lng":-78.866,"entrance_notes":"","parking_notes":"","accessibility":{},"access_points":[{"id":"ed","kind":"emergency","name":"Emergency entrance","lat":42.9011,"lng":-78.8661,"level":"1","notes":""}]}'::jsonb) as access_points_ready;
