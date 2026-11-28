import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';

test('database lifecycle, report permissions, renewal approval and reminders',async()=>{
 const db=new PGlite();
 try{
 await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key,email text);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.sub',true),'')::uuid$$;grant usage on schema auth,public to anon,authenticated;grant execute on function auth.uid() to anon,authenticated;alter default privileges in schema public grant all on tables to anon,authenticated,service_role;alter default privileges in schema public grant all on functions to anon,authenticated,service_role;alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;`);
 await db.exec(await readFile(new URL('../supabase/001_initial.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('../supabase/009_community_lifecycle.sql',import.meta.url),'utf8'));
 const U={owner:'00000000-0000-0000-0000-000000000001',reporter:'00000000-0000-0000-0000-000000000002',staff:'00000000-0000-0000-0000-000000000003',food:'00000000-0000-0000-0000-000000000004',stranger:'00000000-0000-0000-0000-000000000005'};
 const q=async(s,p)=> (await db.query(s,p)).rows;
 for(const[k,v]of Object.entries(U))await q('insert into auth.users values($1,$2)',[v,k+'@example.com']);
 await q("insert into approvers(user_id,display_name,categories) values($1,'Staff','{}'),($2,'Food','{food}')",[U.staff,U.food]);
 const as=async(who,fn)=>{await db.exec(`reset role;set request.jwt.sub='${U[who]||''}';set role ${who?'authenticated':'anon'}`);try{return await fn();}finally{await db.exec('reset role');}};
 const base={title:'Sample room',category:'housing',listing_type:'room',price:900,unit:'/ month',address:'640 Ellicott',lat:42.8963,lng:-78.8689,facts:'Furnished',description:'A sample test listing',contact:'demo@example.com',details:{features:['Furnished']},accessibility:{step_free:'yes'},event_at:null,event_end_at:null};
 async function submit(data=base){await as('owner',()=>q('insert into requests(owner_id,title,category,listing_type,price,unit,address,lat,lng,facts,description,contact,details,accessibility,event_at,event_end_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)',[U.owner,data.title,data.category,data.listing_type,data.price,data.unit,data.address,data.lat,data.lng,data.facts,data.description,data.contact,data.details,data.accessibility,data.event_at,data.event_end_at]));return (await q('select id from requests order by created_at desc limit 1'))[0].id;}
 const approve=async(id,rev=1)=>as('staff',()=>q("select review_request($1,'approve',$2,null)",[id,rev]));
 const r=await submit();await approve(r);let l=(await q('select * from listings where request_id=$1',[r]))[0];
 assert.equal(l.accessibility.step_free,'yes');assert.ok(Date.parse(l.expires_at)>Date.now()+29*864e5);
 assert.equal((await as(null,()=>q('select * from listings'))).length,1);
 await assert.rejects(()=>as('stranger',()=>q('select submit_listing_revision($1,null)',[l.id])));
 const renewal=(await as('owner',()=>q('select submit_listing_revision($1,null) id',[l.id])))[0].id;
 assert.equal((await as(null,()=>q('select * from listings'))).length,1,'old listing stays live until approval');
 await assert.rejects(()=>as('owner',()=>q('select submit_listing_revision($1,null)',[l.id])),'duplicate renewal blocked');
 await assert.rejects(()=>as('owner',()=>q("select review_request($1,'approve',1,null)",[renewal])));
 await approve(renewal);const newer=(await q('select * from listings where request_id=$1',[renewal]))[0];
 assert.equal((await q('select is_published from listings where id=$1',[l.id]))[0].is_published,false);
 assert.equal((await as(null,()=>q('select id from listings')))[0].id,newer.id);await assert.rejects(()=>as('owner',()=>q('select submit_listing_revision($1,null)',[l.id])),'superseded versions cannot be resurrected');
 // Reporter privacy and category-specific administrator workflow.
 const report=(await as('reporter',()=>q("select submit_report($1,'incorrect','The rental price is incorrect') id",[newer.id])))[0].id;
 assert.equal((await as('stranger',()=>q('select * from problem_reports'))).length,0);
 assert.equal((await as('owner',()=>q('select * from problem_reports'))).length,0);
 assert.equal((await as('food',()=>q('select report_queue() q')))[0].q.length,0);
 assert.equal((await as('staff',()=>q('select report_queue() q')))[0].q.length,1);
 await assert.rejects(()=>as('reporter',()=>q("select resolve_report($1,'resolved','I approve myself',true)",[report])));
 await as('staff',()=>q("select resolve_report($1,'investigating','We are checking the price',false)",[report]));
 assert.equal((await as('reporter',()=>q('select my_reports() q')))[0].q[0].status,'investigating');
 await as('staff',()=>q("select resolve_report($1,'resolved','The unavailable listing was removed',true)",[report]));
 assert.equal((await as(null,()=>q('select * from listings'))).length,0);
 await assert.rejects(()=>as('staff',()=>q("select resolve_report($1,'investigating','Reopen report',false)",[report])));
 assert.equal((await q('select count(*)::int n from report_history where report_id=$1',[report]))[0].n,3);
 await assert.rejects(()=>q('delete from report_history'));
 // Expiration is enforced for direct database reads, even without a worker.
 const r2=await submit({...base,title:'Expiry example'});await approve(r2);const l2=(await q('select * from listings where request_id=$1',[r2]))[0];
 await q("update listings set expires_at=now()-interval '1 second' where id=$1",[l2.id]);
 assert.equal((await as(null,()=>q('select * from listings'))).length,0);
 assert.equal((await as('owner',()=>q('select contributor_dashboard() q')))[0].q.listings.length,3,'owner dashboard still sees expired and hidden records');
 const key='unit-test-notifier-key-with-at-least-32-characters';await q("insert into notifier_keys(key_hash) values(sha256(convert_to($1,'UTF8')))",[key]);
 await q("update listings set expires_at=now()+interval '3 days' where id=$1",[l2.id]);
 assert.equal((await as(null,()=>q('select queue_expiry_notices($1) n',[key])))[0].n,1);
 assert.equal((await as(null,()=>q('select queue_expiry_notices($1) n',[key])))[0].n,0);
 await assert.rejects(()=>as(null,()=>q("select queue_expiry_notices('wrong')")));
 // A revision changes category assignments and preserves metadata.
 const r3=await submit({...base,title:'Category revision'});const edited={...base,category:'food',listing_type:'food',price:null,title:'Now a cafe',accessibility:{step_free:'no'}};
 const rev=(await as('owner',()=>q('select revise_request($1,$2) n',[r3,edited])))[0].n;assert.equal(rev,2);
 assert.equal((await as('food',()=>q('select review_queue() q')))[0].q.some(x=>x.id===r3),true);
 await approve(r3,2);const cafe=(await q('select * from listings where request_id=$1',[r3]))[0];assert.equal(cafe.accessibility.step_free,'no');assert.ok(Date.parse(cafe.expires_at)>Date.now()+89*864e5);
 // A renewal cannot silently lower a two-person approval requirement.
 await q("insert into approvers(user_id,display_name,categories) values($1,'Second','{}')",[U.stranger]);
 await q('update requests set required_approvals=2 where id=$1',[r3]);
 const two=(await as('owner',()=>q('select submit_listing_revision($1,null) id',[cafe.id])))[0].id;
 assert.equal((await q('select required_approvals from requests where id=$1',[two]))[0].required_approvals,2);
 await approve(two);assert.equal((await q('select status from requests where id=$1',[two]))[0].status,'pending');
 await as('stranger',()=>q("select review_request($1,'approve',1,null)",[two]));
 assert.equal((await q('select status from requests where id=$1',[two]))[0].status,'approved');
 // Ongoing events remain public until their end; invalid end dates fail.
 await assert.rejects(()=>submit({...base,category:'events',listing_type:'events',event_at:new Date(Date.now()+36e5).toISOString(),event_end_at:new Date(Date.now()-36e5).toISOString()}));
 }finally{await db.close();}
});
