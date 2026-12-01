import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import {validateHospital,validateAccessPoints,hospitalOrigins,accessPointsFor,publicHospitals} from '../hospitals.mjs';
import {validateChat,createChatbot} from '../chatbot.mjs';
import {frameAncestors,createServer} from '../server.mjs';

const sql=name=>readFile(new URL('../supabase/'+name,import.meta.url),'utf8');
const setup=`create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key,email text);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.sub',true),'')::uuid$$;grant usage on schema auth,public to anon,authenticated;grant execute on function auth.uid() to anon,authenticated;alter default privileges in schema public grant all on tables to anon,authenticated,service_role;alter default privileges in schema public grant all on functions to anon,authenticated,service_role;alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;`;
const hospital={name:'Sample hospital',aliases:['SH'],address:'100 High Street',website:'https://example.org/',source_url:'https://example.org/contact',phone:'',lat:42.90124,lng:-78.86596,entrance_notes:'',parking_notes:'',accessibility:{}};
const ed={id:'ed',kind:'emergency',name:'Emergency entrance',lat:42.9010,lng:-78.8662,level:'1',notes:'Open 24 hours'};
const garage={id:'garage',kind:'visitor_parking',name:'Visitor garage',lat:42.9020,lng:-78.8650,level:'P2',notes:''};

test('access points validate in the browser/server layer and become walking origins',()=>{
 const clean=validateHospital({...hospital,access_points:[ed,{...garage,extra:'dropped'}]});
 assert.deepEqual(clean.access_points.map(a=>a.id),['ed','garage']);assert.equal(clean.access_points[1].extra,undefined);
 assert.equal(validateHospital(hospital).access_points,undefined,'records without points are unchanged');
 for(const bad of [[ed,ed],[{...ed,kind:'helipad'}],[{...ed,lat:44}],[{...ed,id:'Bad ID'}],[{...ed,name:''}],[{...ed,level:'x'.repeat(21)}],Array.from({length:13},(_,i)=>({...ed,id:'p'+i})),'not a list'])assert.throws(()=>validateAccessPoints(bad));
 const [h]=publicHospitals([{id:'h1',revision:1,is_published:true,last_verified_at:'2026-11-30T00:00:00Z',data:clean}]);
 const origins=hospitalOrigins([h]);assert.deepEqual(origins.map(o=>o.id),['hospital/h1','hospital/h1/ed','hospital/h1/garage']);assert.match(origins[1].name,/Emergency entrance \(level 1\)/);
 const fromGarage={lat:garage.lat,lng:garage.lng};
 assert.equal(accessPointsFor(h,fromGarage)[0].id,'garage','nearest first');assert.equal(accessPointsFor(h,fromGarage,'emergency')[0].id,'ed','requested kind first');
});

test('database accepts approved access points through the existing independent review and rejects bad pins',async()=>{
 const db=new PGlite();const q=async(s,p)=>(await db.query(s,p)).rows;
 const ids={owner:'00000000-0000-0000-0000-000000000001',staff:'00000000-0000-0000-0000-000000000002'};
 const as=async(who,fn)=>{await db.exec(`reset role;set request.jwt.sub='${ids[who]||''}';set role ${who?'authenticated':'anon'}`);try{return await fn();}finally{await db.exec('reset role');}};
 try{
  await db.exec(setup);for(const f of ['001_initial.sql','009_community_lifecycle.sql'])await db.exec(await sql(f));
  for(const [name,id] of Object.entries(ids))await q('insert into auth.users values($1,$2)',[id,name+'@test.example']);
  await q("insert into approvers(user_id,display_name,categories) values($1,'General','{}')",[ids.staff]);
  for(const f of ['010_hospital_directory.sql','011_sole_approver.sql','012_hospital_access_points.sql'])await db.exec(await sql(f));
  const submit=(payload,hid=null,rev=0)=>as('owner',()=>q('select submit_hospital_request($1,$2,$3,$4,$5) id',[hid,rev,'upsert',payload,'Adding exact entrance and parking points']));
  const data={...hospital,access_points:[ed,garage]};
  const id=(await submit(data))[0].id;
  await as('staff',()=>q('select review_hospital_request($1,$2,$3,true)',[id,'approve','Walked the site and checked each pin']));
  const pub=(await as(null,()=>q('select data from hospitals')))[0].data;assert.equal(pub.access_points.length,2);assert.equal(pub.access_points[0].level,'1');
  for(const bad of [[ed,ed],[{...ed,kind:'helipad'}],[{...ed,lat:44}],[{...ed,id:'BAD'}],[{...ed,secret:true}],[{...ed,lat:'42.9'}],Array.from({length:13},(_,i)=>({...ed,id:'p'+i}))])
   await assert.rejects(()=>submit({...data,name:'Other '+Math.random(),access_points:bad}),undefined,JSON.stringify(bad).slice(0,60));
  assert.equal((await q('select valid_hospital_data($1) ok',[hospital]))[0].ok,true,'existing records without points stay valid');
  assert.equal((await as(null,()=>q("select valid_hospital_access_points('[]'::jsonb) ok")))[0].ok,true,'preflight RPC is callable with the publishable key');
 }finally{await db.close();}
});

test('011: a sole approver is assigned their own listing requests and revisions; others are not',async()=>{
 const db=new PGlite();const q=async(s,p)=>(await db.query(s,p)).rows;
 const U={sam:'00000000-0000-0000-0000-000000000001',other:'00000000-0000-0000-0000-000000000002',second:'00000000-0000-0000-0000-000000000003'};
 const as=async(who,fn)=>{await db.exec(`reset role;set request.jwt.sub='${U[who]}';set role authenticated`);try{return await fn();}finally{await db.exec('reset role');}};
 try{
  await db.exec(setup);for(const f of ['001_initial.sql','009_community_lifecycle.sql','011_sole_approver.sql'])await db.exec(await sql(f));
  for(const [k,v] of Object.entries(U))await q('insert into auth.users values($1,$2)',[v,k+'@example.com']);
  await q("insert into approvers(user_id,display_name,categories) values($1,'Sam','{}')",[U.sam]);
  const add=who=>as(who,()=>q("insert into requests(owner_id,title,category,listing_type,price,unit,address,lat,lng,facts,description,contact) values($1,'Room','housing','room',900,'/ month','640 Ellicott',42.8963,-78.8689,'Furnished','A sample room listing','x@example.com')",[U[who]])).then(()=>q('select id from requests order by created_at desc limit 1')).then(r=>r[0].id);
  const assigned=async id=>(await q('select approver_id from request_approvers where request_id=$1',[id])).map(r=>r.approver_id);
  const own=await add('sam');assert.deepEqual(await assigned(own),[U.sam]);
  assert.deepEqual(await assigned(await add('other')),[U.sam]);
  await as('sam',()=>q("select revise_request($1,$2)",[own,{title:'Room near campus',category:'housing',listing_type:'room',price:950,unit:'/ month',address:'640 Ellicott',lat:42.8963,lng:-78.8689,facts:'Furnished',description:'A revised room listing',contact:'x@example.com'}]));
  assert.deepEqual(await assigned(own),[U.sam],'revision keeps the sole approver');
  await q("insert into approvers(user_id,display_name,categories) values($1,'Second','{}')",[U.second]);
  assert.deepEqual(await assigned(await add('sam')),[U.second],'with another approver, nobody reviews their own request');
 }finally{await db.close();}
});

test('chat accepts a device or map location without sending coordinates to Claude',async()=>{
 assert.equal(validateChat({message:'hi'}).location,null);
 const here=validateChat({message:'parking near me',origin_id:'here',location:{lat:42.899123456,lng:-78.867654321}});
 assert.deepEqual([here.location.lat,here.location.lng],[42.89912,-78.86765]);
 assert.throws(()=>validateChat({message:'x',origin_id:'here'}),/location was not received/);
 assert.throws(()=>validateChat({message:'x',origin_id:'pin',location:{lat:43.2,lng:-78.8}}),/three miles/);
 const row={id:'10000000-0000-0000-0000-000000000001',revision:1,is_published:true,last_verified_at:'2026-11-30T00:00:00Z',data:validateHospital({...hospital,access_points:[ed,garage]})};
 let sent;const bot=createChatbot({env:{ANTHROPIC_API_KEY:'test'},sb:async path=>path.includes('/hospitals?')?[row]:[],fetchImpl:async(url,options)=>{sent=options.body;return {ok:true,json:async()=>({stop_reason:'tool_use',content:[{type:'tool_use',name:'search_neighborhood',input:{category:'hospitals',query:'sample',origin_id:'here',access_kind:'emergency'}}]})};}});
 const out=await bot.reply({message:'Where is the ER entrance?',origin_id:'here',location:{lat:42.9019,lng:-78.8651}},{headers:{},socket:{remoteAddress:'127.0.0.1'}});
 assert.ok(!sent.includes('42.9019')&&!sent.includes('-78.8651'),'coordinates never go to Anthropic');assert.match(sent,/Your current location/);
 assert.equal(out.origin.id,'here');assert.equal(out.hospitals[0].access_points[0].kind,'emergency');assert.match(out.message,/Emergency entrance \(level 1\)/);
});

test('bnmc.org may frame the app with location allowed; other sites may not',async()=>{
 assert.deepEqual(frameAncestors(),['https://bnmc.org','https://www.bnmc.org']);assert.deepEqual(frameAncestors('none'),[]);
 assert.deepEqual(frameAncestors("https://bnmc.org; script-src *, http://evil.example https://ok.example:8443"),['https://ok.example:8443']);
 for(const [env,expect] of [[{},"frame-ancestors 'self' https://bnmc.org https://www.bnmc.org;"],[{FRAME_ANCESTORS:'none'},"frame-ancestors 'none';"]]){
  const server=createServer({DEMO_MODE:'true',...env});await new Promise(r=>server.listen(0,'127.0.0.1',r));
  try{const res=await fetch(`http://127.0.0.1:${server.address().port}/`);const csp=res.headers.get('content-security-policy');assert.ok(csp.includes(expect),csp);assert.equal(res.headers.get('x-frame-options'),null);assert.match(res.headers.get('permissions-policy'),/geolocation=\(self\)/);}
  finally{server.close();}
 }
});
