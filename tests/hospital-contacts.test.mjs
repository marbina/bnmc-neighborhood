import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {JSDOM} from 'jsdom';
import {validateContact,hospitalRoutes,readHospitals} from '../hospitals.mjs';

const sql=name=>readFile(new URL('../supabase/'+name,import.meta.url),'utf8');
const setup=`create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key,email text);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.sub',true),'')::uuid$$;grant usage on schema auth,public to anon,authenticated;grant execute on function auth.uid() to anon,authenticated;alter default privileges in schema public grant all on tables to anon,authenticated,service_role;alter default privileges in schema public grant all on functions to anon,authenticated,service_role;alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;`;
const H='10000000-0000-0000-0000-000000000001';

test('013: only general approvers appoint contacts; the public sees name, title and organization only',async()=>{
 const db=new PGlite();const q=async(s,p)=>(await db.query(s,p)).rows;
 const U={staff:'00000000-0000-0000-0000-000000000001',kaleida:'00000000-0000-0000-0000-000000000002',other:'00000000-0000-0000-0000-000000000003'};
 const as=async(who,fn)=>{await db.exec(`reset role;set request.jwt.sub='${U[who]||''}';set role ${who?'authenticated':'anon'}`);try{return await fn();}finally{await db.exec('reset role');}};
 try{
  await db.exec(setup);for(const f of ['001_initial.sql','009_community_lifecycle.sql'])await db.exec(await sql(f));
  for(const [k,v] of Object.entries(U))await q('insert into auth.users values($1,$2)',[v,k+'@Example.com']);
  await q("insert into approvers(user_id,display_name,categories) values($1,'Staff','{}')",[U.staff]);
  for(const f of ['010_hospital_directory.sql','011_sole_approver.sql','012_hospital_access_points.sql','013_hospital_contacts.sql'])await db.exec(await sql(f));
  const draft=(await q("select id from hospital_requests where payload->>'name' like 'Buffalo General%'"))[0].id;
  await as('staff',()=>q("select review_hospital_request($1,'approve','Checked the official source and pin',true)",[draft]));
  const hid=(await q('select id from hospitals'))[0].id;
  const appoint=(who,email)=>as(who,()=>q("select appoint_hospital_contact($1,$2,'J. Smith','Facilities Manager','Kaleida Health') id",[hid,email]));
  await assert.rejects(()=>appoint('kaleida','kaleida@example.com'),/General approver/);
  await assert.rejects(()=>appoint('staff','nobody@example.com'),/sign in to the site once/);
  const id=(await appoint('staff','KALEIDA@example.com '))[0].id;
  const cards=await as(null,()=>q('select * from hospital_contact_cards()'));
  assert.deepEqual(cards.map(c=>Object.keys(c).sort()),[['display_name','hospital_id','organization','title']],'no user id or email');
  assert.equal(cards[0].title,'Facilities Manager');
  await assert.rejects(()=>as(null,()=>q('select * from hospital_contacts')));
  assert.equal((await as('other',()=>q('select * from hospital_contacts'))).length,0,'others cannot list contacts');
  assert.equal((await as('kaleida',()=>q('select * from hospital_contacts'))).length,1,'the contact sees their own appointment');
  assert.equal((await q("select count(*)::int n from notifications where owner_id=$1 and kind='hospital_update'",[U.kaleida]))[0].n,1);
  // The contact's suggestion still needs independent review.
  const data=(await q('select data from hospitals'))[0].data;
  const req=(await as('kaleida',()=>q("select submit_hospital_request($1,1,'upsert',$2,'Adding the emergency entrance') id",[hid,{...data,access_points:[{id:'ed',kind:'emergency',name:'Emergency Department',lat:42.9009,lng:-78.8655,level:'1',notes:''}]}])))[0].id;
  assert.equal((await as(null,()=>q('select data from hospitals')))[0].data.access_points,undefined,'not public before approval');
  await as('staff',()=>q("select review_hospital_request($1,'approve','Checked the door location on site',true)",[req]));
  assert.equal((await as(null,()=>q('select data from hospitals')))[0].data.access_points.length,1);
  await assert.rejects(()=>as('kaleida',()=>q('select remove_hospital_contact($1)',[id])));
  await as('staff',()=>q('select remove_hospital_contact($1)',[id]));
  assert.equal((await as(null,()=>q('select * from hospital_contact_cards()'))).length,0);
 }finally{await db.close();}
});

test('contact API validates input, requires an approver to list all, and cards attach to hospitals',async()=>{
 assert.throws(()=>validateContact({hospital_id:H,email:'bad',display_name:'X'}));assert.throws(()=>validateContact({hospital_id:H,email:'a@b.co',display_name:''}));
 assert.deepEqual(validateContact({hospital_id:H,email:' a@b.co ',display_name:' J ',title:'T',organization:'O',user_id:'forged'}),{hospital_id:H,email:'a@b.co',display_name:'J',title:'T',organization:'O'});
 const calls=[],answers=[];const sb=async(path,options)=>{calls.push({path,options});if(path.includes('is_hospital_reviewer'))return false;if(path.includes('/hospitals?'))return [{id:H,revision:1,is_published:true,last_verified_at:'2026-11-30T00:00:00Z',data:{name:'BGMC',aliases:[],address:'100 High',lat:42.9012,lng:-78.8659}}];if(path.includes('hospital_contact_cards'))return [{hospital_id:H,display_name:'J. Smith',title:'Facilities Manager',organization:'Kaleida Health'}];return 'id';};
 const ctx={send:(code,data)=>answers.push({code,data}),sb,bearer:'tok'};
 await hospitalRoutes({...ctx,path:'/api/hospital-contacts',req:{method:'GET',url:'/api/hospital-contacts'}});assert.equal(answers.at(-1).code,403);
 await hospitalRoutes({...ctx,path:'/api/hospital-contacts',req:{method:'POST'},body:async()=>({hospital_id:H,email:'a@b.co',display_name:'J'})});
 assert.equal(answers.at(-1).code,201);assert.equal(calls.at(-1).options.token,'tok');assert.match(calls.at(-1).path,/appoint_hospital_contact/);
 const [h]=await readHospitals(async p=>sb(p));assert.deepEqual(h.maintained_by,[{name:'J. Smith',title:'Facilities Manager',organization:'Kaleida Health'}]);
 const [old]=await readHospitals(async p=>{if(p.includes('hospital_contact_cards'))throw Error('missing 013');return sb(p);});assert.deepEqual(old.maintained_by,[],'works before 013 is applied');
});

test('card shows the appointed contact; the contact gets an update button; staff can appoint',async()=>{
 const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
 const dom=new JSDOM(html,{url:'http://localhost:3085/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window,q=s=>w.document.querySelector(s),posts=[];
 const h={id:H,revision:1,name:'Hospital',aliases:[],address:'100 High Street',website:'https://example.org/',source_url:'https://example.org/',phone:'',lat:42.90124,lng:-78.86596,accessibility:{},last_verified_at:new Date().toISOString(),maintained_by:[{name:'J. <b>Smith</b>',title:'Facilities Manager',organization:'Kaleida Health'}]};
 w.sessionStorage.setItem('nearby-token','t');w.AbortSignal.timeout=()=>undefined;w.confirm=()=>true;
 w.fetch=async(url,options={})=>{const path=String(url);if(options.method==='POST'){posts.push({path,body:JSON.parse(options.body)});return {ok:true,json:async()=>({id:'x'})};}return {ok:true,json:async()=>path==='/api/config'?{demo:false,chat:{enabled:false}}:path==='/api/me'?{staff:true,id:'s'}:path==='/api/hospitals'?[h]:path==='/api/hospital-contacts?mine=1'?[{hospital_id:H}]:path==='/api/hospital-contacts'?[{id:'20000000-0000-0000-0000-000000000001',hospital_id:H,user_id:'u',display_name:'J. Smith',title:'',organization:''}]:[]};};
 w.HTMLElement.prototype.scrollIntoView=function(){};w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;};w.ResizeObserver=class{observe(){}};w.setInterval=()=>1;
 const tick=async()=>{for(let i=0;i<20;i++)await new Promise(r=>setImmediate(r));};
 try{
  for(const file of ['neighborhood.js','listing-fields.js','app.js','workflow.js','getting-around.js','listing-extras.js','community.js','chatbot.js','hospitals.js','roles.js'])new vm.Script(await readFile(new URL('../public/'+file,import.meta.url),'utf8'),{filename:file}).runInContext(dom.getInternalVMContext());
  await w.appReady;await tick();await w.HospitalUI.open(H);await tick();
  assert.match(q('.maintained-by').textContent,/J\. <b>Smith<\/b>, Facilities Manager, Kaleida Health/);assert.equal(q('.maintained-by b'),null,'escaped');
  assert.ok([...q('#hospital-point-add').querySelectorAll('button')].some(b=>b.textContent==='Update entrances and parking'));
  assert.match(q('#contact-list').textContent,/J\. Smith/);
  const f=q('#contact-form');f.elements.email.value='person@kaleidahealth.org';f.elements.display_name.value='Pat Lee';f.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();
  assert.deepEqual(posts.at(-1),{path:'/api/hospital-contacts',body:{hospital_id:H,email:'person@kaleidahealth.org',display_name:'Pat Lee',title:'',organization:''}});
 }finally{w.close();}
});

test('role errors say what went wrong without exposing other database errors',async()=>{
 const fail=msg=>async()=>{throw Object.assign(Error('db'),{upstream:400,dbMessage:msg});};
 const call=sb=>hospitalRoutes({send:()=>{},sb,bearer:'t',path:'/api/people',req:{method:'POST'},body:async()=>({email:'a@b.co',display_name:'A',categories:[],is_active:true})});
 await assert.rejects(()=>call(fail('No account uses that email. Ask the person to sign in to the site once, then try again.')),/Authentication → Add user/);
 await assert.rejects(()=>call(fail('Keep at least one active general approver. Add another general approver first.')),/Keep at least one active general approver/);
 await assert.rejects(()=>call(fail('relation "secret_table" does not exist')),e=>!/secret_table/.test(e.message));
});
