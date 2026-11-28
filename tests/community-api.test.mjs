import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {createServer} from '../server.mjs';
const id='11111111-1111-1111-1111-111111111111';
test('community APIs enforce authentication, validation and forward only the caller token',async()=>{
 const calls=[];const upstream=http.createServer(async(req,res)=>{let body='';for await(const b of req)body+=b;calls.push({url:req.url,body:body?JSON.parse(body):null,token:req.headers.authorization});res.setHeader('Content-Type','application/json');if(req.url==='/auth/v1/user')return res.end('{"id":"00000000-0000-0000-0000-000000000001"}');if(req.url.includes('submit_report')||req.url.includes('submit_listing_revision'))return res.end(JSON.stringify(id));res.end('{}');});
 await new Promise(r=>upstream.listen(0,'127.0.0.1',r));const server=createServer({SUPABASE_URL:'http://127.0.0.1:'+upstream.address().port,SUPABASE_PUBLISHABLE_KEY:'test-publishable',DEMO_MODE:'false'});await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;const headers={Authorization:'Bearer test-user-token','Content-Type':'application/json'};
 try{
 for(const path of ['dashboard','admin-dashboard','reports','reports?mine=1'])assert.equal((await fetch(base+'/api/'+path)).status,401);
 const bad=await fetch(base+'/api/reports',{method:'POST',headers,body:JSON.stringify({listing_id:id,reason:'incorrect',detail:'no'})});assert.equal(bad.status,400);
 const good=await fetch(base+'/api/reports',{method:'POST',headers,body:JSON.stringify({listing_id:id,reason:'incorrect',detail:'This price is incorrect',status:'resolved',reporter_id:'spoof'})});assert.equal(good.status,201);assert.equal(calls.at(-1).url,'/rest/v1/rpc/submit_report');assert.deepEqual(Object.keys(calls.at(-1).body).sort(),['p_detail','p_listing','p_reason']);assert.equal(calls.at(-1).token,'Bearer test-user-token');
 assert.equal((await fetch(base+'/api/reports/'+id,{method:'PATCH',headers,body:JSON.stringify({status:'investigating',resolution:'Checking now',hide_listing:true})})).status,400);
 assert.equal((await fetch(base+'/api/listings/'+id+'/renew',{method:'POST',headers,body:'{}'})).status,201);assert.equal(calls.at(-1).body.p,null);
 assert.equal((await fetch(base+'/api/dashboard',{headers})).status,200);assert.equal(calls.at(-1).url,'/rest/v1/rpc/contributor_dashboard');
 const listing={title:'Test',category:'housing',listing_type:'room',price:900,unit:'/ month',address:'640 Ellicott',lat:42.8963,lng:-78.8689,facts:'Room',description:'Sample room',contact:'demo@example.com',accessibility:{step_free:'yes'},expires_at:'2099-01-01',is_published:true};
 assert.equal((await fetch(base+'/api/listings/'+id+'/revision',{method:'POST',headers,body:JSON.stringify(listing)})).status,201);assert.equal(calls.at(-1).body.p.accessibility.step_free,'yes');assert.equal(calls.at(-1).body.p.expires_at,undefined);assert.equal(calls.at(-1).body.p.is_published,undefined);
 const walk=await fetch(base+'/api/walking?from_lat=42.8963&from_lng=-78.8689&to_lat=42.899&to_lng=-78.866').then(r=>r.json());assert.equal(walk.estimated,true);
 assert.equal((await fetch(base+'/community.js')).status,200);assert.equal((await fetch(base+'/neighborhood.js')).status,200);
 }finally{await new Promise(r=>server.close(r));await new Promise(r=>upstream.close(r));}
});
