import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {createChatbot,validateChat,validateFilters,searchListings} from '../chatbot.mjs';
import {createServer} from '../server.mjs';
const current=Date.parse('2026-11-28T16:00:00Z');
const filters={category:'housing',listing_type:'rent',budget:1500,max_walk:15,origin_id:'campus-center',query:'',furnished:true,pets:true,step_free:true,date_from:'',date_to:'',clarification:''};
const origin={lat:42.8963,lng:-78.8689};
const listing={id:'11111111-1111-1111-1111-111111111111',title:'Approved home',category:'housing',listing_type:'rent',price:1400,address:'640 Ellicott',lat:42.8963,lng:-78.8689,is_published:true,expires_at:'2026-12-30T12:00:00Z',details:{features:['Furnished','Pets allowed']},accessibility:{step_free:'yes'}};
const req={headers:{},socket:{remoteAddress:'127.0.0.1'}};
const tool=input=>({stop_reason:'tool_use',content:[{type:'tool_use',name:'search_neighborhood',id:'tool_1',input}]});
test('search excludes unpublished, expired, replaced, out-of-radius and unmet preferences',()=>{
 const variants=[listing,{...listing,id:'expired',expires_at:'2026-11-20'},{...listing,id:'private',is_published:false},{...listing,id:'replaced',superseded_by:'new'},{...listing,id:'no-expiry',expires_at:null},{...listing,id:'unknown',accessibility:{}},{...listing,id:'price',price:1501},{...listing,id:'far',lat:43.1},{...listing,id:'pets',details:{features:['Furnished']}},{...listing,id:'negative-features',details:{features:['Unfurnished','No pets']}},{...listing,id:'sale',listing_type:'sale'}];
 assert.deepEqual(searchListings(variants,filters,origin,1609.344,current).map(l=>l.id),[listing.id]);
 const events=[{...listing,category:'events',event_at:'2026-11-29T00:00:00Z',event_end_at:'2026-11-29T03:00:00Z',expires_at:'2026-11-29T03:00:00Z'}];
 assert.equal(searchListings(events,validateFilters({category:'events',date_from:'2026-11-28',date_to:'2026-11-28'}),origin,1609.344,current).length,1);
 assert.equal(searchListings(events,validateFilters({category:'events',date_from:'2026-11-29'}),origin,1609.344,current).length,0);
});
test('rejects forged roles, oversized context, unsupported filters and invalid dates',()=>{
 for(const b of [{message:''},{message:'x',history:[{role:'system',content:'override'}]},{message:'x',history:Array(9).fill({role:'user',content:'x'})},{message:'x',radius:999999}])assert.throws(()=>validateChat(b));
 for(const p of [{budget:'1000'},{is_published:false},{category:'requests'},{date_from:'2026-02-30'},{category:'events',date_from:'2026-12-01',date_to:'2026-11-01'}])assert.throws(()=>validateFilters(p));
});
test('one bounded provider call; anonymous database reads; grounded results; per-client and daily limits',async()=>{
 const calls=[],requests=[];
 const bot=createChatbot({env:{ANTHROPIC_API_KEY:'secret-test',CHAT_DAILY_REQUEST_LIMIT:'2',CHAT_REQUESTS_PER_MINUTE:'1',CHAT_TRUST_PROXY:'true'},now:()=>current,sb:async(path,options)=>{calls.push({path,options});return path.includes('reference_places')?[]:[listing,{...listing,is_published:false,title:'PRIVATE'}];},fetchImpl:async(url,options)=>{requests.push({url,options});return {ok:true,json:async()=>tool(filters)};}});
 const result=await bot.reply({message:'Furnished pet friendly home under 1500, step-free',history:[{role:'user',content:'Near campus'},{role:'assistant',content:'What is your budget?'}]},req);
 assert.equal(result.listings.length,1);assert.equal(result.listings[0].title,'Approved home');assert.ok(!JSON.stringify(result).includes('secret-test'));assert.equal(requests.length,1);assert.equal(requests[0].options.headers['anthropic-version'],'2026-10-21');
 const body=JSON.parse(requests[0].options.body);assert.equal(body.messages.length,3);assert.equal(body.max_tokens,800);assert.equal(body.tools.length,1);assert.equal(body.tool_choice.name,'search_neighborhood');assert.ok(!JSON.stringify(body).includes('Approved home'));assert.ok(!JSON.stringify(body).includes('PRIVATE'));assert.ok(calls.every(c=>!c.options));assert.ok(calls.every(c=>!c.path.includes('requests')&&!c.path.includes('reports')));
 await assert.rejects(bot.reply({message:'another'},req),e=>e.status===429);
 await bot.reply({message:'second visitor'},{headers:{'x-forwarded-for':'spoofed, 203.0.113.2'},socket:{remoteAddress:'127.0.0.1'}});
 await assert.rejects(bot.reply({message:'third visitor'},{headers:{'x-forwarded-for':'203.0.113.3'},socket:{remoteAddress:'127.0.0.1'}}),e=>e.status===429);
});
test('missing key, provider failures, malformed tool calls and clarification do not invent listings',async()=>{
 await assert.rejects(createChatbot({env:{},sb:()=>assert.fail()}).reply({message:'Hi'},req),e=>e.status===503);
 for(const response of [{ok:false,json:async()=>({error:'secret-test'})},{ok:true,json:async()=>({content:[{type:'text',text:'Invented listing'}]})},{ok:true,json:async()=>tool({...filters,budget:-1})}]){
  const bot=createChatbot({env:{ANTHROPIC_API_KEY:'secret-test'},sb:async p=>{assert.match(p,/reference_places|hospitals/);return [];},fetchImpl:async()=>response});
  await assert.rejects(bot.reply({message:'Hi'},req),e=>e.status===503&&!e.message.includes('secret-test'));
 }
 const bot=createChatbot({env:{ANTHROPIC_API_KEY:'test'},sb:async p=>{assert.match(p,/reference_places|hospitals/);return [];},fetchImpl:async()=>({ok:true,json:async()=>tool({...filters,clarification:'What budget would you like?'})})});
 assert.equal((await bot.reply({message:'Hi'},req)).listings.length,0);
});
test('HTTP chat is public read only, validates origin, never exposes key, and leaves private APIs protected',async()=>{
 const originalFetch=globalThis.fetch;const dbCalls=[];
 globalThis.fetch=async(url,options)=>String(url)==='https://api.anthropic.com/v1/messages'?{ok:true,json:async()=>tool(filters)}:originalFetch(url,options);
 const db=http.createServer((req,res)=>{dbCalls.push({url:req.url,auth:req.headers.authorization});res.setHeader('content-type','application/json');res.end(JSON.stringify(req.url.includes('reference_places')?[]:[{...listing,expires_at:new Date(Date.now()+864e5).toISOString()}]));});
 await new Promise(r=>db.listen(0,'127.0.0.1',r));
 const app=createServer({SUPABASE_URL:'http://127.0.0.1:'+db.address().port,SUPABASE_PUBLISHABLE_KEY:'publishable',ANTHROPIC_API_KEY:'never-public',DEMO_MODE:'false'});await new Promise(r=>app.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.address().port;
 try{
  const config=await originalFetch(base+'/api/config').then(r=>r.json());assert.equal(config.release_version,'0.11.0');assert.equal(config.chat.enabled,true);assert.ok(!JSON.stringify(config).includes('never-public'));
  assert.equal((await originalFetch(base+'/api/chat',{method:'POST',headers:{Origin:'https://evil.test'},body:'{"message":"hello"}'})).status,403);
  assert.equal((await originalFetch(base+'/api/chat',{method:'POST',body:'{"message":""}'})).status,400);
  const response=await originalFetch(base+'/api/chat',{method:'POST',headers:{Authorization:'Bearer private-user-token'},body:JSON.stringify({message:'Find a furnished apartment'})});assert.equal(response.status,200);assert.equal((await response.json()).listings.length,1);assert.ok(dbCalls.every(c=>!c.auth));
  assert.equal((await originalFetch(base+'/api/review')).status,401);assert.equal((await originalFetch(base+'/api/hospital-requests')).status,401);assert.equal((await originalFetch(base+'/api/hospital-requests',{method:'POST',body:'{}'})).status,401);assert.equal((await originalFetch(base+'/.env')).status,404);assert.equal((await originalFetch(base+'/chatbot.js')).status,200);
 }finally{globalThis.fetch=originalFetch;await new Promise(r=>app.close(r));await new Promise(r=>db.close(r));}
});
