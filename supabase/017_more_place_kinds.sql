-- BNMC Nearby 017: more kinds of places in the campus directory.
-- Apply once after 016. Adds two kinds to directory records: "clinic" (doctor's office or
-- medical practice) and "business". Existing kinds stay: hospital, university (including
-- university properties), research, other. Same review, pins, access points and contacts.
-- Only BNMC's own function in the bnmc schema changes; nothing in public. No rows change.
begin;
create or replace function bnmc.valid_hospital_data(p jsonb) returns boolean language plpgsql immutable set search_path='' as $$
declare k text; a jsonb;
begin
 if p is null or jsonb_typeof(p)<>'object' or length(p::text)>14000 then return false; end if;
 if exists(select 1 from jsonb_object_keys(p) t(k) where t.k not in ('name','aliases','address','website','source_url','phone','lat','lng','entrance_notes','parking_notes','accessibility','access_points','kind')) then return false; end if;
 if p ? 'kind' and (jsonb_typeof(p->'kind')<>'string' or p->>'kind' not in ('hospital','clinic','university','research','business','other')) then return false; end if;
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
 if jsonb_typeof(p->'lat') is distinct from 'number' or jsonb_typeof(p->'lng') is distinct from 'number' or not bnmc.within_campus((p->>'lat')::double precision,(p->>'lng')::double precision) then return false; end if;
 if jsonb_typeof(p->'aliases') is distinct from 'array' or jsonb_array_length(p->'aliases')>10 then return false; end if;
 for a in select value from jsonb_array_elements(p->'aliases') loop
  if jsonb_typeof(a)<>'string' or length(btrim(a#>>'{}')) not between 1 and 120 then return false; end if;
 end loop;
 if not bnmc.valid_hospital_access_points(p->'access_points') then return false; end if;
 return coalesce(bnmc.valid_accessibility(p->'accessibility'),false);
exception when others then return false;
end $$;
revoke all on function bnmc.valid_hospital_data(jsonb) from public,anon,authenticated;
grant execute on function bnmc.valid_hospital_data(jsonb) to anon,authenticated;
commit;

-- Check: should return true.
select bnmc.valid_hospital_data('{"kind":"clinic","name":"Check","aliases":[],"address":"1 Test St","website":"https://example.org/","source_url":"https://example.org/","phone":"","lat":42.9012,"lng":-78.866,"entrance_notes":"","parking_notes":"","accessibility":{}}'::jsonb) as clinic_kind_ready;
