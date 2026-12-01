import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
import {readFile,readdir} from 'node:fs/promises';

const setup=`create role anon;create role authenticated;create role service_role;create schema auth;
create table auth.users(instance_id uuid,id uuid primary key,aud text,role text,email text,encrypted_password text,email_confirmed_at timestamptz,raw_app_meta_data jsonb,raw_user_meta_data jsonb,created_at timestamptz,updated_at timestamptz,confirmation_token text,recovery_token text,email_change_token_new text,email_change text);
create table auth.identities(id uuid primary key,user_id uuid references auth.users(id),provider_id text,identity_data jsonb,provider text,last_sign_in_at timestamptz,created_at timestamptz,updated_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.sub',true),'')::uuid$$;
create schema extensions;create extension pgcrypto schema extensions;
grant usage on schema auth,public to anon,authenticated;grant execute on function auth.uid() to anon,authenticated;alter default privileges in schema public grant all on tables to anon,authenticated,service_role;alter default privileges in schema public grant all on functions to anon,authenticated,service_role;alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;`;
const script=await readFile(new URL('../scripts/manage-people.sql',import.meta.url),'utf8');
const withList=list=>script.replace(/people jsonb := '\[[\s\S]*?\]';/,`people jsonb := '${JSON.stringify(list).replaceAll("'","''")}';`);

test('manage-people.sql creates accounts, sets roles and contacts, protects the last admin, before and after 016',async()=>{
 const db=new PGlite({extensions:{pgcrypto}});const q=async(s,p)=>(await db.query(s,p)).rows;
 const file=f=>readFile(new URL('../supabase/'+f,import.meta.url),'utf8');
 try{
  await db.exec(setup);
  const files=(await readdir(new URL('../supabase/',import.meta.url))).filter(f=>/^\d{3}_.*\.sql$/.test(f)).sort();
  for(const f of files.filter(f=>f<'010'))await db.exec(await file(f));
  await q("insert into auth.users(id,email) values('00000000-0000-0000-0000-000000000001','smarrazzo@bnmc.org')");
  await q("insert into approvers(user_id,display_name,categories) values('00000000-0000-0000-0000-000000000001','Sam','{}')");
  for(const f of files.filter(f=>f>='010'&&f<'016'))await db.exec(await file(f));
  await q("update hospitals set is_published=true where false");// none yet
  await db.exec(`set request.jwt.sub='00000000-0000-0000-0000-000000000001'`);
  await q("select review_hospital_request(id,'approve','Checked the source and pin',true) from hospital_requests where payload->>'name' like 'Buffalo General%'");
  await db.exec(`reset request.jwt.sub`);
  // The shipped list works as is when the accounts exist.
  await q("insert into auth.users(id,email) values('00000000-0000-0000-0000-000000000002','sarah.warner@bnmc.org')");
  const out=await db.exec(script);
  const report=out.at(-1).rows;
  assert.deepEqual(report.filter(r=>r.role==='admin').map(r=>r.email),['sarah.warner@bnmc.org','smarrazzo@bnmc.org']);
  // New accounts, a category approver, a building contact, removal.
  await db.exec(withList([{email:'Parking@BNMC.org',name:'Parking Office',role:'approver',categories:['parking'],password:'temporary-pass-123'},{email:'pat@kaleidahealth.org',name:'Pat Lee',role:'contact',building:'buffalo general',title:'Facilities Manager',organization:'Kaleida Health',password:'temporary-pass-456'},{email:'sarah.warner@bnmc.org',role:'remove'}]));
  const parking=(await q("select u.id,u.encrypted_password,a.categories from auth.users u join approvers a on a.user_id=u.id where u.email='parking@bnmc.org'"))[0];
  assert.deepEqual(parking.categories,['parking']);assert.ok((await q("select extensions.crypt('temporary-pass-123',$1)=$1 ok",[parking.encrypted_password]))[0].ok,'password stored as a bcrypt hash');
  assert.equal((await q("select count(*)::int n from auth.identities where user_id=$1",[parking.id]))[0].n,1);
  assert.equal((await q("select display_name from hospital_contacts c join auth.users u on u.id=c.user_id where u.email='pat@kaleidahealth.org' and c.is_active"))[0].display_name,'Pat Lee');
  assert.equal((await q("select is_active from approvers a join auth.users u on u.id=a.user_id where u.email='sarah.warner@bnmc.org'"))[0].is_active,false);
  assert.ok((await q("select count(*)::int n from role_audit"))[0].n>=3);
  // Safety checks change nothing.
  await assert.rejects(()=>db.exec(withList([{email:'smarrazzo@bnmc.org',role:'remove'}])),/leaves no active admin/);
  assert.equal((await q("select is_active from approvers a join auth.users u on u.id=a.user_id where u.email='smarrazzo@bnmc.org'"))[0].is_active,true);
  await assert.rejects(()=>db.exec(withList([{email:'new@bnmc.org',role:'admin'}])),/temporary "password"/);
  await assert.rejects(()=>db.exec(withList([{email:'x@bnmc.org',role:'approver',categories:['hospitals'],password:'temporary-pass-789'}])),/needs categories/);
  await assert.rejects(()=>db.exec(withList([{email:'smarrazzo@bnmc.org',role:'owner'}])),/Unknown role/);
  // After 016 the same script works on bnmc.
  await db.exec(await file('016_bnmc_schema.sql'));
  const after=(await db.exec(withList([{email:'sarah.warner@bnmc.org',name:'Sarah Warner',role:'admin'}]))).at(-1).rows;
  assert.deepEqual(after.filter(r=>r.role==='admin').map(r=>r.email),['sarah.warner@bnmc.org','smarrazzo@bnmc.org']);
  assert.equal(after.find(r=>r.email==='pat@kaleidahealth.org').building,'Buffalo General Medical Center / Gates Vascular Institute');
 }finally{await db.close();}
});
