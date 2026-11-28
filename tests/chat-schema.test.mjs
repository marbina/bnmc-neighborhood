import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import {CHAT_COLUMNS} from '../chatbot.mjs';
test('every chatbot listing projection is a real database column after migration 009',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key,email text);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.sub',true),'')::uuid$$;grant usage on schema auth,public to anon,authenticated;`);
  await db.exec(await readFile(new URL('../supabase/001_initial.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../supabase/009_community_lifecycle.sql',import.meta.url),'utf8'));
  await db.exec('set role anon');
  assert.deepEqual((await db.query('select '+CHAT_COLUMNS+' from public.listings where is_published=true order by published_at desc limit 1000')).rows,[]);
 }finally{await db.close();}
});
