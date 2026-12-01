import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import {createProfile} from '../supabase-profile.mjs';

const setup=`create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}');create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.sub',true),'')::uuid$$;grant usage on schema auth,public to anon,authenticated;grant execute on function auth.uid() to anon,authenticated;alter default privileges in schema public grant all on tables to anon,authenticated,service_role;alter default privileges in schema public grant all on functions to anon,authenticated,service_role;alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;`;
// Stand-ins for the other applications that share the live project (from the 2026-11-30 inventory).
const otherApps=`create table public.profiles(id uuid primary key,email text,name text);
create function public.handle_new_user() returns trigger language plpgsql security definer set search_path to 'public' as $$begin insert into public.profiles(id,email,name) values(new.id,new.email,split_part(new.email,'@',1)) on conflict(id) do nothing;return new;end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();
create table public.events(id serial primary key,title text);insert into public.events(title) values('Other app event');
create function public.my_role() returns text language sql stable as $$select 'admin'::text$$;
create or replace function public.is_staff() returns boolean language sql stable security definer set search_path to 'public' as $$ select coalesce(public.my_role() in ('admin','pm','design','sales'), false) $$;`;

test('016 moves BNMC into the bnmc schema, everything still works there, other apps are untouched, and rollback restores public',async()=>{
 const db=new PGlite();const q=async(s,p)=>(await db.query(s,p)).rows;
 const U={sam:'00000000-0000-0000-0000-000000000001',poster:'00000000-0000-0000-0000-000000000002',second:'00000000-0000-0000-0000-000000000003'};
 const as=async(who,fn)=>{await db.exec(`reset role;set request.jwt.sub='${U[who]||''}';set role ${who?'authenticated':'anon'}`);try{return await fn();}finally{await db.exec('reset role');}};
 const file=f=>readFile(new URL('../supabase/'+f,import.meta.url),'utf8');
 try{
  await db.exec(setup);
  const files=(await readdir(new URL('../supabase/',import.meta.url))).filter(f=>/^\d{3}_.*\.sql$/.test(f)).sort();
  for(const f of files.filter(f=>f<'010'))await db.exec(await file(f));
  for(const [k,v] of Object.entries(U))await q('insert into auth.users(id,email) values($1,$2)',[v,k+'@example.com']);
  await q("insert into approvers(user_id,display_name,categories) values($1,'Sam','{}')",[U.sam]);
  await db.exec(otherApps);
  for(const f of files.filter(f=>f>='010'&&f<'016'))await db.exec(await file(f));
  const before=(await q('select count(*)::int n from requests'))[0].n;
  await db.exec(await file('016_bnmc_schema.sql'));
  await db.exec(await file('016_bnmc_schema.sql'));// second run is a no-op
  // Layout
  assert.equal((await q("select count(*)::int n from pg_tables where schemaname='bnmc'"))[0].n,19);
  assert.equal((await q("select count(*)::int n from pg_tables where schemaname='public' and tablename in ('listings','requests','approvers','hospitals','notifications')"))[0].n,0);
  assert.equal((await q("select count(*)::int n from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='bnmc' and p.prosrc ~ 'public\\.(listings|requests|approvers|notifications|hospitals|request_approvers|is_hospital_reviewer|within_campus)\\M'"))[0].n,0,'no BNMC function still points at public');
  assert.equal((await q('select count(*)::int n from bnmc.requests'))[0].n,before,'data moved, not copied or lost');
  // Other applications untouched
  assert.match((await q("select pg_get_functiondef('public.is_staff()'::regprocedure) d"))[0].d,/my_role/);
  assert.equal((await q('select title from public.events'))[0].title,'Other app event');
  await q("insert into auth.users(id,email) values('00000000-0000-0000-0000-000000000009','sarah@example.com')");
  assert.equal((await q("select name from public.profiles where email='sarah@example.com'"))[0].name,'sarah','sign-up trigger still works');
  // BNMC workflow inside bnmc: submit → assigned → approve → published and visible to the public
  await as('poster',()=>q("insert into bnmc.requests(owner_id,title,category,listing_type,price,unit,address,lat,lng,facts,description,contact) values($1,'Room','housing','room',900,'/ month','640 Ellicott',42.8963,-78.8689,'Furnished','A sample room listing','x@example.com')",[U.poster]));
  const rid=(await q('select id from bnmc.requests order by created_at desc limit 1'))[0].id;
  assert.equal((await q('select count(*)::int n from bnmc.request_approvers where request_id=$1',[rid]))[0].n,1,'trigger assigned the approver');
  assert.ok((await as('sam',()=>q('select bnmc.review_queue() x')))[0].x.some(r=>r.id===rid));
  await as('sam',()=>q("select bnmc.review_request($1,'approve',1,null)",[rid]));
  assert.equal((await as(null,()=>q("select title from bnmc.listings where title='Room'"))).length,1,'published and readable anonymously');
  assert.ok((await q("select count(*)::int n from bnmc.notifications where owner_id=$1",[U.poster]))[0].n>=1);
  // Staff, roles, hospitals
  assert.equal((await as('sam',()=>q('select bnmc.bnmc_is_staff() x')))[0].x,true);
  await as('sam',()=>q('select bnmc.moderator_dashboard()'));
  await as('sam',()=>q("select bnmc.set_approver('second@example.com','Second','{}',true)"));
  assert.equal((await as('second',()=>q('select bnmc.people_and_roles() x')))[0].x.approvers.length,2);
  const draft=(await as('sam',()=>q("select id from bnmc.hospital_requests where payload->>'name' like 'Buffalo General%'")))[0].id;
  await as('second',()=>q("select bnmc.review_hospital_request($1,'approve','Checked the official source and pin',true)",[draft]));
  assert.equal((await as(null,()=>q('select * from bnmc.hospitals'))).length,1);
  await as(null,()=>q('select * from bnmc.hospital_contact_cards()'));
  await assert.rejects(()=>as('poster',()=>q('select bnmc.people_and_roles()')),undefined,'permissions still enforced');
  await assert.rejects(()=>as(null,()=>q('select * from bnmc.approvers')),undefined,'RLS and grants moved with the tables');
  // Rollback
  await db.exec(await readFile(new URL('../supabase/rollback/016_bnmc_schema_rollback.sql',import.meta.url),'utf8'));
  assert.equal((await q("select count(*)::int n from pg_tables where schemaname='bnmc'"))[0].n,0);
  await as('poster',()=>q("insert into public.requests(owner_id,title,category,listing_type,price,unit,address,lat,lng,facts,description,contact) values($1,'Room 2','housing','room',950,'/ month','640 Ellicott',42.8963,-78.8689,'Furnished','Another sample room','x@example.com')",[U.poster]));
  const r2=(await q("select id from public.requests where title='Room 2'"))[0].id;
  await as('sam',()=>q("select public.review_request($1,'approve',1,null)",[r2]));
  assert.equal((await as(null,()=>q("select title from public.listings where title='Room 2'"))).length,1,'works again in public after rollback');
  assert.match((await q("select pg_get_functiondef('public.is_staff()'::regprocedure) d"))[0].d,/my_role/,'rollback left the other app alone');
  // And forward again
  await db.exec(await file('016_bnmc_schema.sql'));
  assert.equal((await q("select count(*)::int n from pg_tables where schemaname='bnmc'"))[0].n,19);
 }finally{await db.close();}
});

test('the app asks for the bnmc schema once it exists, and uses public until then',async()=>{
 let exposed=false,t=0;const calls=[];
 const fetchImpl=async(url,o)=>{calls.push(o.headers);return {ok:exposed};};
 const p=createProfile({SUPABASE_URL:'https://x.supabase.co',SUPABASE_PUBLISHABLE_KEY:'k'},fetchImpl,()=>t);
 assert.deepEqual(await p.headers('/rest/v1/listings'),{});assert.deepEqual(await p.headers('/auth/v1/user'),{});
 exposed=true;t+=30000;assert.deepEqual(await p.headers('/rest/v1/listings'),{},'cached for a minute');
 t+=31000;assert.deepEqual(await p.headers('/rest/v1/listings'),{'Accept-Profile':'bnmc'});
 assert.deepEqual(await p.headers('/rest/v1/rpc/review_queue','POST'),{'Content-Profile':'bnmc','Accept-Profile':'bnmc'});
 assert.equal(calls[0]['Accept-Profile'],'bnmc');
 const pinned=createProfile({SUPABASE_URL:'https://x',SUPABASE_PUBLISHABLE_KEY:'k',SUPABASE_SCHEMA:'public'},async()=>{throw Error('should not probe');});
 assert.deepEqual(await pinned.headers('/rest/v1/listings'),{});
});

test('guardrail: migrations after 016 never create or change objects in public',async()=>{
 const files=(await readdir(new URL('../supabase/',import.meta.url))).filter(f=>/^\d{3}_.*\.sql$/.test(f)&&f>='017');
 for(const f of files){const sql=await readFile(new URL('../supabase/'+f,import.meta.url),'utf8');
  assert.doesNotMatch(sql,/\b(create|alter|drop)\s+(or\s+replace\s+)?(table|function|view|trigger|type|policy|index)\s+(if\s+(not\s+)?exists\s+)?public\./i,f+' writes to the shared public schema; use bnmc');
  assert.doesNotMatch(sql,/\bon\s+public\./i,f+' attaches to an object in public');}
});
