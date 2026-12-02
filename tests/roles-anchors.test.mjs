import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import vm from 'node:vm';
import {JSDOM} from 'jsdom';
import {validateHospital,hospitalRoutes} from '../hospitals.mjs';

const setup=`create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key,email text);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.sub',true),'')::uuid$$;grant usage on schema auth,public to anon,authenticated;grant execute on function auth.uid() to anon,authenticated;alter default privileges in schema public grant all on tables to anon,authenticated,service_role;alter default privileges in schema public grant all on functions to anon,authenticated,service_role;alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;`;

test('014 on the full migration chain: roles are managed safely and anchors are drafted privately',async()=>{
 const db=new PGlite();const q=async(s,p)=>(await db.query(s,p)).rows;
 const U={sam:'00000000-0000-0000-0000-000000000001',food:'00000000-0000-0000-0000-000000000002',second:'00000000-0000-0000-0000-000000000003',poster:'00000000-0000-0000-0000-000000000004'};
 const as=async(who,fn)=>{await db.exec(`reset role;set request.jwt.sub='${U[who]||''}';set role ${who?'authenticated':'anon'}`);try{return await fn();}finally{await db.exec('reset role');}};
 try{
  await db.exec(setup);
  const files=(await readdir(new URL('../supabase/',import.meta.url))).filter(f=>/^\d{3}_.*\.sql$/.test(f)).sort();
  for(const f of files.filter(f=>f<'010'))await db.exec(await readFile(new URL('../supabase/'+f,import.meta.url),'utf8'));
  for(const [k,v] of Object.entries(U))await q('insert into auth.users values($1,$2)',[v,k+'@example.com']);
  await q("insert into approvers(user_id,display_name,categories) values($1,'Sam','{}')",[U.sam]);
  await q("insert into reference_places(id,kind,name,lat,lng) values('ub-jacobs','building','UB Jacobs School of Medicine and Biomedical Sciences',42.8996,-78.8702)");
  for(const f of files.filter(f=>f>='010'&&f<'016'))await db.exec(await readFile(new URL('../supabase/'+f,import.meta.url),'utf8'));
  // Anchor drafts are private, typed, and use the campus building pin when one matches.
  const drafts=await as('sam',()=>q("select payload from hospital_requests where status='pending' and payload ? 'kind' order by payload->>'name'"));
  assert.deepEqual(drafts.map(d=>d.payload.kind),['research','university']);
  assert.equal(drafts[1].payload.lat,42.8996,'matched the campus building pin');
  assert.equal((await as(null,()=>q('select * from hospitals'))).length,0);
  assert.equal((await q("select valid_hospital_data($1) ok",[{...drafts[0].payload,kind:'mall'}]))[0].ok,false);
  // Only general approvers manage roles.
  await assert.rejects(()=>as('food',()=>q('select people_and_roles()')));
  await assert.rejects(()=>as('sam',()=>q("select set_approver('nobody@example.com','X','{}',true)")),/sign in to the site once/);
  // A food request waiting before the food approver exists is assigned when they are added.
  await as('poster',()=>q("insert into requests(owner_id,title,category,listing_type,price,unit,address,lat,lng,facts,description,contact) values($1,'Cafe','food','food',null,'Coffee shop','640 Ellicott',42.8963,-78.8689,'Coffee','A sample coffee listing','x@example.com')",[U.poster]));
  await as('sam',()=>q("select set_approver('FOOD@example.com','Food reviewer',array['food'],true)"));
  assert.equal((await q('select count(*)::int n from request_approvers where approver_id=$1',[U.food]))[0].n,1);
  await assert.rejects(()=>as('food',()=>q("select set_approver('food@example.com','Me','{}',true)")),/General approver/,'a category approver cannot promote themselves');
  // The last general approver cannot be removed or narrowed.
  await assert.rejects(()=>as('sam',()=>q("select set_approver('sam@example.com','Sam','{}',false)")),/at least one active general approver/);
  await assert.rejects(()=>as('sam',()=>q("select set_approver('sam@example.com','Sam',array['food'],true)")),/at least one active general approver/);
  await as('sam',()=>q("select set_approver('second@example.com','Second','{}',true)"));
  const people=(await as('second',()=>q('select people_and_roles() x')))[0].x;
  assert.equal(people.approvers.length,3);assert.ok(people.approvers.some(a=>a.email==='food@example.com'));assert.equal(people.recent.length,2);
  assert.equal((await as('food',()=>q('select * from role_audit'))).length,0,'audit is private to general approvers');
  await assert.rejects(()=>q('delete from role_audit'));
  // With two general approvers, the second can approve the anchor draft submitted by nobody, and Sam's own edits.
  await as('second',()=>q("select review_hospital_request(id,'approve','Checked the official source and the building pin',true) from hospital_requests where payload->>'kind'='university'"));
  assert.equal((await as(null,()=>q('select data from hospitals')))[0].data.kind,'university');
 }finally{await db.close();}
});

test('server: anchor kinds validate and the people API checks its input',async()=>{
 const h={name:'UB Jacobs',aliases:[],address:'955 Main Street',website:'https://medicine.buffalo.edu/',source_url:'https://medicine.buffalo.edu/',phone:'',lat:42.8996,lng:-78.8702,entrance_notes:'',parking_notes:'',accessibility:{}};
 assert.equal(validateHospital({...h,kind:'university'}).kind,'university');assert.equal(validateHospital({...h,kind:'hospital'}).kind,undefined,'hospital is the default');assert.throws(()=>validateHospital({...h,kind:'mall'}));
 const calls=[];const ctx={send:()=>{},sb:async(path,options)=>{calls.push({path,options});return {};},bearer:'tok'};
 for(const bad of [{email:'x',display_name:'A',categories:[],is_active:true},{email:'a@b.co',display_name:'',categories:[],is_active:true},{email:'a@b.co',display_name:'A',categories:['hospitals'],is_active:true},{email:'a@b.co',display_name:'A',categories:[]}])
  await assert.rejects(()=>hospitalRoutes({...ctx,path:'/api/people',req:{method:'POST'},body:async()=>bad}));
 await hospitalRoutes({...ctx,path:'/api/people',req:{method:'POST'},body:async()=>({email:' a@b.co ',display_name:'A',categories:['food','food'],is_active:true,user_id:'forged'})});
 assert.deepEqual(calls.at(-1).options.body,{p_email:'a@b.co',p_name:'A',p_categories:['food'],p_active:true});assert.equal(calls.at(-1).options.token,'tok');
});

test('people screen lists roles and saves changes; institutions have their own directory',async()=>{
 const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
 const dom=new JSDOM(html,{url:'http://localhost:3086/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window,q=s=>w.document.querySelector(s),posts=[];
 const base={revision:1,aliases:[],website:'https://example.org/',source_url:'https://example.org/',phone:'',accessibility:{},last_verified_at:new Date().toISOString()};
 const hs=[{...base,id:'10000000-0000-0000-0000-000000000001',name:'General Hospital',address:'1 High',lat:42.9012,lng:-78.8659},{...base,id:'10000000-0000-0000-0000-000000000002',kind:'university',name:'Medical School <i>',address:'955 Main',lat:42.8996,lng:-78.8702}];
 const people={approvers:[{user_id:'u1',email:'sam@example.com',display_name:'Sam',categories:[],is_active:true,is_me:true},{user_id:'u2',email:'f@example.com',display_name:'Food <b>',categories:['food'],is_active:true}],contacts:[],recent:[]};
 w.sessionStorage.setItem('nearby-token','t');w.AbortSignal.timeout=()=>undefined;w.confirm=()=>true;
 w.fetch=async(url,options={})=>{const path=String(url);if(options.method==='POST'){posts.push({path,body:JSON.parse(options.body)});return {ok:true,json:async()=>({ok:true})};}return {ok:true,json:async()=>path==='/api/config'?{demo:false,chat:{enabled:false}}:path==='/api/me'?{staff:true,id:'u1'}:path==='/api/hospitals'?hs:path==='/api/people'?people:[]};};
 w.HTMLElement.prototype.scrollIntoView=function(){};w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;};w.ResizeObserver=class{observe(){}};w.setInterval=()=>1;
 const tick=async()=>{for(let i=0;i<20;i++)await new Promise(r=>setImmediate(r));};
 try{
  for(const file of ['neighborhood.js','listing-fields.js','app.js','workflow.js','getting-around.js','listing-extras.js','community.js','chatbot.js','hospitals.js','roles.js'])new vm.Script(await readFile(new URL('../public/'+file,import.meta.url),'utf8'),{filename:file}).runInContext(dom.getInternalVMContext());
  await w.appReady;await tick();
  await w.RolesUI.open();assert.match(q('#role-list').textContent,/Food <b>/);assert.equal(q('#role-list b'),null,'names are escaped');assert.ok(q('.warn-note'),'warns about a single general approver');
  const f=q('#role-form');f.elements.email.value='new@example.com';f.elements.display_name.value='Events reviewer';f.querySelector('[value=events]').checked=true;f.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();
  assert.deepEqual(posts.at(-1),{path:'/api/people',body:{email:'new@example.com',display_name:'Events reviewer',categories:['events'],is_active:true}});
  await w.HospitalUI.directory('anchors');assert.match(q('#hospital-results').textContent,/Medical School <i>/);assert.doesNotMatch(q('#hospital-results').textContent,/General Hospital/);
  await w.HospitalUI.directory();assert.match(q('#hospital-results').textContent,/General Hospital/);assert.doesNotMatch(q('#hospital-results').textContent,/Medical School/);
  await w.HospitalUI.open(hs[1].id);assert.match(q('#modal-body .eyebrow').textContent,/UNIVERSITY/);assert.doesNotMatch(q('#modal-body').textContent,/call 911/);await tick();
 }finally{w.close();}
});

test('017: doctors’ offices and businesses are valid kinds; the server and campus directory accept them',async()=>{
 const db=new PGlite();const q=async(s,p)=>(await db.query(s,p)).rows;
 try{
  await db.exec(setup);
  const files=(await readdir(new URL('../supabase/',import.meta.url))).filter(f=>/^\d{3}_.*\.sql$/.test(f)).sort();
  for(const f of files)await db.exec(await readFile(new URL('../supabase/'+f,import.meta.url),'utf8'));
  const base={name:'Campus Dental',aliases:[],address:'1 High Street',website:'https://example.org/',source_url:'https://example.org/',phone:'',lat:42.9001,lng:-78.8680,entrance_notes:'',parking_notes:'',accessibility:{}};
  for(const kind of ['clinic','business','university','research','other','hospital'])assert.equal((await q('select bnmc.valid_hospital_data($1) ok',[{...base,kind}]))[0].ok,true,kind);
  assert.equal((await q('select bnmc.valid_hospital_data($1) ok',[{...base,kind:'mall'}]))[0].ok,false);
  assert.equal((await q("select count(*)::int n from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='valid_hospital_data'"))[0].n,0,'nothing added back to public');
 }finally{await db.close();}
 assert.equal(validateHospital({name:'Campus Dental',aliases:[],address:'1 High Street',website:'https://example.org/',source_url:'https://example.org/',phone:'',lat:42.9001,lng:-78.8680,entrance_notes:'',parking_notes:'',accessibility:{},kind:'clinic'}).kind,'clinic');
});
