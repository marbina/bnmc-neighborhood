import test from 'node:test';
import assert from 'node:assert/strict';
import {validateHospital,publicHospitals,searchHospitals,hospitalRoutes,hospitalOrigins} from '../hospitals.mjs';
import {createChatbot} from '../chatbot.mjs';
const id='10000000-0000-0000-0000-000000000001';
const h={name:'Sample hospital',aliases:['Former Name','SH'],address:'100 High Street',website:'https://example.org/',source_url:'https://example.org/contact',phone:'716-555-0100',lat:42.90124,lng:-78.86596,entrance_notes:'Check official entrance information',parking_notes:'Check official visitor information',accessibility:{step_free:'unknown'}};
const row={id,data:validateHospital(h),revision:1,is_published:true,last_verified_at:'2026-11-28T00:00:00Z'};
test('hospital validation strips control fields and public search respects radius, aliases and unknown access',()=>{
 const clean=validateHospital({...h,is_published:true,reviewer_id:'forged'});assert.equal(clean.is_published,undefined);assert.equal(clean.accessibility.accessible_parking,'unknown');
 for(const data of [{...h,website:'javascript:alert(1)'},{...h,website:'https://u:p@example.org/'},{...h,lat:44},{...h,phone:'<script>'},{...h,aliases:Array(11).fill('x')},{...h,accessibility:{step_free:'certified'}}])assert.throws(()=>validateHospital(data));
 const hospitals=publicHospitals([row,{...row,id:'private',is_published:false},{...row,id:'far',data:{...h,lat:44}}]);assert.equal(hospitals.length,1);
 assert.equal(searchHospitals(hospitals,{query:'former name'},h,1609.344).length,1);assert.equal(searchHospitals(hospitals,{query:'SH'},h,1609.344).length,1);assert.equal(searchHospitals(hospitals,{step_free:true},h,1609.344).length,0);assert.equal(searchHospitals(hospitals,{},h,482.8032).length,0);
 assert.equal(hospitalOrigins(hospitals)[0].id,'hospital/'+id);
});
test('hospital APIs forward only validated changes with the caller token and check reviewer access',async()=>{
 const calls=[],answers=[];const sb=async(path,options)=>{calls.push({path,options});if(path.includes('is_hospital_reviewer'))return false;if(path.includes('/hospitals?'))return [row];return id;};
 const context={send:(code,data)=>answers.push({code,data}),sb,bearer:'user-token'};
 await hospitalRoutes({...context,path:'/api/hospitals',req:{method:'GET'},publicRead:true});assert.equal(answers.at(-1).data.length,1);assert.equal(calls.at(-1).options,undefined);
 await hospitalRoutes({...context,path:'/api/hospital-requests',req:{method:'GET',url:'/api/hospital-requests'}});assert.equal(answers.at(-1).code,403);
 await hospitalRoutes({...context,path:'/api/hospital-requests',req:{method:'POST'},body:async()=>({action:'upsert',data:{...h,is_published:true},note:'Please verify this new hospital',owner_id:'spoof'})});
 assert.equal(answers.at(-1).code,201);const last=calls.at(-1);assert.equal(last.options.token,'user-token');assert.equal(last.options.body.p_payload.is_published,undefined);assert.deepEqual(Object.keys(last.options.body).sort(),['p_action','p_hospital','p_note','p_payload','p_revision']);
 await assert.rejects(()=>hospitalRoutes({...context,path:'/api/hospital-requests/'+id+'/review',req:{method:'POST'},body:async()=>({decision:'approve',comment:'Verified sources',verified:false})}));
});
test('Claude searches approved hospitals and uses the selected hospital for nearby listings',async()=>{
 const requests=[];let category='hospitals';
 const bot=createChatbot({env:{ANTHROPIC_API_KEY:'test'},sb:async(path,options)=>{assert.equal(options,undefined);if(path.includes('reference_places'))return [];if(path.includes('/hospitals?'))return [row,{...row,id:'hidden',data:{...h,name:'PRIVATE HOSPITAL'},is_published:false}];return [{id:'home',title:'Home near hospital',category:'housing',listing_type:'rent',is_published:true,price:1200,lat:h.lat,lng:h.lng,expires_at:new Date(Date.now()+864e5).toISOString()}];},fetchImpl:async(url,options)=>{const body=JSON.parse(options.body);requests.push(body);return {ok:true,json:async()=>({stop_reason:'tool_use',content:[{type:'tool_use',name:'search_neighborhood',input:{category,origin_id:category==='housing'?'hospital/'+id:'campus-center',query:category==='hospitals'?'Former Name':'',max_walk:10}}]})};}});
 const req={headers:{},socket:{remoteAddress:'127.0.0.1'}};const first=await bot.reply({message:'Where is Former Name hospital?'},req);assert.equal(first.hospitals.length,1);assert.equal(first.hospitals[0].id,id);assert.equal(first.listings.length,0);assert.ok(!JSON.stringify(requests).includes('PRIVATE HOSPITAL'));
 category='housing';const next=await bot.reply({message:'Find apartments within a ten minute walk',origin_id:'hospital/'+id},req);assert.equal(next.listings.length,1);assert.equal(next.origin.id,'hospital/'+id);assert.equal(next.listings[0].walking.minutes,1);
});
