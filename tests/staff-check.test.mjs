import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';

const setup=`create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key,email text);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.sub',true),'')::uuid$$;grant usage on schema auth,public to anon,authenticated;grant execute on function auth.uid() to anon,authenticated;alter default privileges in schema public grant all on tables to anon,authenticated,service_role;alter default privileges in schema public grant all on functions to anon,authenticated,service_role;alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;`;

test('015: BNMC uses its own staff check and leaves another app\'s is_staff() alone',async()=>{
 const db=new PGlite();const q=async(s,p)=>(await db.query(s,p)).rows;
 const sam='00000000-0000-0000-0000-000000000001';
 const as=async fn=>{await db.exec(`reset role;set request.jwt.sub='${sam}';set role authenticated`);try{return await fn();}finally{await db.exec('reset role');}};
 try{
  await db.exec(setup);
  const files=(await readdir(new URL('../supabase/',import.meta.url))).filter(f=>/^\d{3}_.*\.sql$/.test(f)).sort();
  for(const f of files.filter(f=>f<'015'))await db.exec(await readFile(new URL('../supabase/'+f,import.meta.url),'utf8'));
  await q('insert into auth.users values($1,$2)',[sam,'smarrazzo@bnmc.org']);
  await q("insert into approvers(user_id,display_name,categories) values($1,'Sam','{}')",[sam]);
  // Simulate the other application in the shared project replacing is_staff().
  await db.exec(`create function public.my_role() returns text language sql stable as $$select null::text$$;grant execute on function public.my_role() to authenticated;
   create or replace function public.is_staff() returns boolean language sql stable security definer set search_path to 'public' as $$ select coalesce(public.my_role() in ('admin','pm','design','sales'), false) $$;`);
  assert.equal((await as(()=>q('select is_staff() x')))[0].x,false,'reproduces the live problem');
  await assert.rejects(()=>as(()=>q('select moderator_dashboard()')));
  await db.exec(await readFile(new URL('../supabase/015_bnmc_staff_check.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../supabase/015_bnmc_staff_check.sql',import.meta.url),'utf8'));
  assert.equal((await as(()=>q('select bnmc_is_staff() x')))[0].x,true);
  assert.equal((await as(()=>q('select is_staff() x')))[0].x,false,'the other app\'s function is unchanged');
  assert.match((await q("select pg_get_functiondef('public.is_staff()'::regprocedure) d"))[0].d,/my_role/);
  await as(()=>q('select moderator_dashboard()'));
  await q("update approvers set is_active=false where user_id=$1",[sam]);
  assert.equal((await as(()=>q('select bnmc_is_staff() x')))[0].x,false);
 }finally{await db.close();}
});
