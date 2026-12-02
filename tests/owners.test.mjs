import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import vm from 'node:vm';
import {JSDOM} from 'jsdom';
import {validateClaim,validateOwnerChanges,ownerRoutes} from '../owners.mjs';

const setup=`create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key,email text);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.sub',true),'')::uuid$$;grant usage on schema auth,public to anon,authenticated;grant execute on function auth.uid() to anon,authenticated;alter default privileges in schema public grant all on tables to anon,authenticated,service_role;alter default privileges in schema public grant all on functions to anon,authenticated,service_role;alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;`;

test('018: claim → staff approval → owner update → staff approval changes the public listing',async()=>{
 const db=new PGlite();const q=async(s,p)=>(await db.query(s,p)).rows;
 const U={sam:'00000000-0000-0000-0000-000000000001',owner:'00000000-0000-0000-0000-000000000002',food:'00000000-0000-0000-0000-000000000003',other:'00000000-0000-0000-0000-000000000004'};
 const as=async(who,fn)=>{await db.exec(`reset role;set request.jwt.sub='${U[who]||''}';set role ${who?'authenticated':'anon'}`);try{return await fn();}finally{await db.exec('reset role');}};
 try{
  await db.exec(setup);
  const files=(await readdir(new URL('../supabase/',import.meta.url))).filter(f=>/^\d{3}_.*\.sql$/.test(f)).sort();
  for(const f of files.filter(f=>f<'010'))await db.exec(await readFile(new URL('../supabase/'+f,import.meta.url),'utf8'));
  for(const [k,v] of Object.entries(U))await q('insert into auth.users values($1,$2)',[v,k+'@example.com']);
  await q("insert into approvers(user_id,display_name,categories) values($1,'Sam','{}'),($2,'Food','{food}')",[U.sam,U.food]);
  for(const f of files.filter(f=>f>='010'))await db.exec(await readFile(new URL('../supabase/'+f,import.meta.url),'utf8'));
  // A published café (posted by Sam, approved by the food approver).
  await as('sam',()=>q("insert into bnmc.requests(owner_id,title,category,listing_type,price,unit,address,lat,lng,facts,description,contact,details) values($1,'Corner Cafe','food','food',null,'Cafe','640 Ellicott',42.8965,-78.869,'Cafe','Coffee and pastries','https://cornercafe.example',$2)",[U.sam,{hours:'Mon–Fri 7–3'}]));
  const rid=(await q('select id from bnmc.requests'))[0].id;
  await as('food',()=>q("select bnmc.review_request($1,'approve',1,null)",[rid]));
  const lid=(await q('select id from bnmc.listings'))[0].id;
  // Claim
  const claim=(await as('owner',()=>q("select bnmc.submit_listing_claim($1,'Maria Lopez','Owner','716-555-0100','I am the owner; call the cafe and ask for Maria.') id",[lid])))[0].id;
  await assert.rejects(()=>as('owner',()=>q("select bnmc.submit_listing_claim($1,'Maria','Owner','','Second claim attempt here') id",[lid])),/already have a claim/);
  assert.ok((await q("select count(*)::int n from bnmc.notifications where kind='owner_review'"))[0].n>=2,'reviewers notified');
  await assert.rejects(()=>as('owner',()=>q("select bnmc.submit_owner_update($1,$2)",[lid,{hours:'Daily'}])),/approved owner/,'cannot edit before approval');
  await assert.rejects(()=>as('other',()=>q("select bnmc.review_listing_claim($1,'approve',null)",[claim])),/Approver access/);
  assert.equal((await as('other',()=>q('select * from bnmc.listing_claims'))).length,0,'claims are private');
  const queue=(await as('food',()=>q('select bnmc.owner_review_queue() x')))[0].x;
  assert.equal(queue.claims[0].email,'owner@example.com');assert.equal(queue.owners.length,0,'owner list is for general approvers');
  await assert.rejects(()=>as('food',()=>q("select bnmc.review_listing_claim($1,'reject','')",[claim])),/note/);
  await as('food',()=>q("select bnmc.review_listing_claim($1,'approve',null)",[claim]));
  assert.deepEqual((await as(null,()=>q('select * from bnmc.owner_managed_listings() x'))).map(r=>r.x),[lid]);
  // Update
  for(const bad of [{hours:'x'.repeat(121)},{website:'http://insecure.example'},{image_url:'https://x.example/a.svg'},{secret:'1'},{}])
   await assert.rejects(()=>as('owner',()=>q("select bnmc.submit_owner_update($1,$2)",[lid,bad])),undefined,JSON.stringify(bad));
  const upd=(await as('owner',()=>q("select bnmc.submit_owner_update($1,$2) id",[lid,{hours:'Daily 7am–6pm',website:'https://cornercafe.example',image_url:'https://cornercafe.example/front.jpg'}])))[0].id;
  assert.equal((await q('select details->>$2 v from bnmc.listings where id=$1',[lid,'hours']))[0].v,'Mon–Fri 7–3','not public until approved');
  await assert.rejects(()=>as('owner',()=>q("select bnmc.review_owner_update($1,'approve',null)",[upd])),/Approver access|own update/);
  await as('sam',()=>q("select bnmc.review_owner_update($1,'approve',null)",[upd]));
  const l=(await as(null,()=>q('select details,image,image_mode from bnmc.listings where id=$1',[lid])))[0];
  assert.equal(l.details.hours,'Daily 7am–6pm');assert.equal(l.details.website,'https://cornercafe.example');assert.equal(l.image,'https://cornercafe.example/front.jpg');assert.equal(l.image_mode,'custom');
  const mine=(await as('owner',()=>q('select bnmc.my_listing_claims() x')))[0].x;assert.equal(mine[0].status,'approved');assert.equal(mine[0].current.hours,'Daily 7am–6pm');
  // Revoke: general approvers only, with a note.
  await assert.rejects(()=>as('food',()=>q("select bnmc.review_listing_claim($1,'revoke','Sold the business')",[claim])),/general approver/);
  await as('sam',()=>q("select bnmc.review_listing_claim($1,'revoke','Business changed hands')",[claim]));
  await assert.rejects(()=>as('owner',()=>q("select bnmc.submit_owner_update($1,$2)",[lid,{hours:'Closed'}])),/approved owner/);
  assert.ok((await q("select count(*)::int n from bnmc.role_audit where action like 'owner_%'"))[0].n>=3,'decisions logged');
 }finally{await db.close();}
});

test('owner API validates input and passes database messages through',async()=>{
 assert.throws(()=>validateClaim({contact_name:'',evidence:'long enough text'}));assert.throws(()=>validateClaim({contact_name:'A',evidence:'short'}));
 assert.deepEqual(validateClaim({contact_name:' Maria ',role_title:'Owner',business_phone:'716-555-0100',evidence:'Call the cafe please',user_id:'x'}),{p_name:'Maria',p_title:'Owner',p_phone:'716-555-0100',p_evidence:'Call the cafe please'});
 assert.deepEqual(validateOwnerChanges({hours:' Daily ',other:'x'}),{hours:'Daily'});
 for(const bad of [{},{website:'http://x.example'},{image_url:'https://x/a.svg'},{phone:'call me'}])assert.throws(()=>validateOwnerChanges(bad));
 const sb=async()=>{throw Object.assign(Error('db'),{upstream:400,dbMessage:'You already have a claim for this listing'});};
 await assert.rejects(()=>ownerRoutes({path:'/api/listings/00000000-0000-4000-8000-000000000001/claim',req:{method:'POST'},send:()=>{},sb,bearer:'t',body:async()=>({contact_name:'Maria',evidence:'Call the cafe please'})}),/already have a claim/);
});

test('detail view offers a claim to signed-in visitors and updates to the owner; staff screen lists claims',async()=>{
 const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
 const dom=new JSDOM(html,{url:'http://localhost:3089/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window,q=s=>w.document.querySelector(s),posts=[];
 const L=id=>({id,status:'approved',title:'Corner Cafe',category:'food',listing_type:'food',price:null,unit:'Cafe',address:'640 Ellicott',lat:42.8965,lng:-78.869,facts:'Cafe',description:'d',contact:'',image:'/placeholder.svg',details:{hours:'Mon–Fri'},accessibility:{},expires_at:'2027-01-01T00:00:00Z',published_at:'2026-12-01T00:00:00Z'});
 const A='00000000-0000-4000-8000-00000000000a',B='00000000-0000-4000-8000-00000000000b';
 w.sessionStorage.setItem('nearby-token','t');w.AbortSignal.timeout=()=>undefined;w.confirm=()=>true;
 w.fetch=async(url,o={})=>{const path=String(url);if(o.method==='POST'){posts.push({path,body:JSON.parse(o.body)});return {ok:true,json:async()=>({id:'x'})};}
  return {ok:true,json:async()=>path==='/api/config'?{demo:false,chat:{enabled:false}}:path==='/api/me'?{staff:true,id:'s'}:path==='/api/listings'?[L(A),L(B)]:path==='/api/owner/managed'?[B]:path==='/api/owner/claims'?[{id:'c1',listing_id:B,status:'approved',current:{hours:'Mon–Fri'}}]:path==='/api/owner/review'?{claims:[{id:'00000000-0000-4000-8000-0000000000c1',listing_id:A,title:'Corner <b>Cafe',category:'food',address:'x',contact_name:'Maria',role_title:'Owner',business_phone:'1',evidence:'call',email:'m@example.com'}],updates:[],owners:[]}:[]};};
 w.HTMLElement.prototype.scrollIntoView=function(){};w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;};w.ResizeObserver=class{observe(){}};w.setInterval=()=>1;w.prompt=()=>'reason';
 const tick=async()=>{for(let i=0;i<20;i++)await new Promise(r=>setImmediate(r));};
 try{
  for(const file of ['neighborhood.js','listing-fields.js','app.js','workflow.js','getting-around.js','listing-extras.js','community.js','chatbot.js','hospitals.js','roles.js','owners.js','mobile.js'])new vm.Script(await readFile(new URL('../public/'+file,import.meta.url),'utf8'),{filename:file}).runInContext(dom.getInternalVMContext());
  await w.appReady;await tick();await new Promise(r=>w.setTimeout(r,30));await tick();w.render();
  assert.ok(q(`.card[data-id="${B}"] .owner-badge`),'owner-managed badge on the card');assert.equal(q(`.card[data-id="${A}"] .owner-badge`),null);
  w.openDetail(A);await tick();
  q('.owner-claim-link').click();const f=q('#claim-form');f.elements.contact_name.value='Maria';f.elements.evidence.value='Call the cafe and ask for Maria';f.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();
  assert.deepEqual(posts.at(-1),{path:`/api/listings/${A}/claim`,body:{contact_name:'Maria',role_title:'',business_phone:'',evidence:'Call the cafe and ask for Maria'}});
  w.openDetail(B);await tick();
  [...w.document.querySelectorAll('.owner-box button')].find(b=>/Update hours/.test(b.textContent)).click();
  const u=q('#owner-form');u.elements.hours.value='Daily 7–6';u.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();
  assert.deepEqual(posts.at(-1),{path:`/api/owner/listings/${B}/update`,body:{hours:'Daily 7–6'}},'only changed fields are sent');
  await w.OwnerUI.review();await tick();
  assert.match(q('#owner-claims').textContent,/Corner <b>Cafe/);assert.equal(q('#owner-claims h3 b'),null,'escaped');
  [...w.document.querySelectorAll('#owner-claims button')].find(b=>b.textContent==='Approve owner').click();await tick();
  assert.deepEqual(posts.at(-1),{path:'/api/owner/claims/00000000-0000-4000-8000-0000000000c1/review',body:{decision:'approve',note:''}});
 }finally{w.close();}
});
