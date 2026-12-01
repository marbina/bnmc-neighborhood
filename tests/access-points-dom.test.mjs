import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {JSDOM} from 'jsdom';
const tick=async()=>{for(let i=0;i<20;i++)await new Promise(r=>setImmediate(r));};
test('access points show, edit, become origins; location and map-picked origins work',async()=>{
 const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
 const dom=new JSDOM(html,{url:'http://localhost:3084/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window,q=s=>w.document.querySelector(s),posts=[];
 const h={id:'10000000-0000-0000-0000-000000000001',revision:1,name:'Hospital <img src=x>',aliases:['Former Name'],address:'100 High Street',website:'https://example.org/',source_url:'https://example.org/contact',phone:'',lat:42.90124,lng:-78.86596,accessibility:{step_free:'unknown'},access_points:[{id:'ed',kind:'emergency',name:'Emergency <b>entrance</b>',lat:42.9010,lng:-78.8662,level:'1',notes:''}],last_verified_at:new Date().toISOString()};
 const staff='00000000-0000-0000-0000-000000000002';
 w.sessionStorage.setItem('nearby-token','test-session');w.AbortSignal.timeout=()=>undefined;
 w.fetch=async(url,options={})=>{const path=String(url);if(options.method==='POST'){posts.push({path,body:JSON.parse(options.body)});return {ok:true,json:async()=>({id:'request',status:'approved'})};}return {ok:true,json:async()=>path==='/api/config'?{demo:false,chat:{enabled:false},hospital_directory:true}:path==='/api/me'?{staff:true,id:staff}:path==='/api/hospitals'?[h]:path==='/api/listings'?[{id:'home',title:'Home near hospital',category:'housing',status:'approved',listing_type:'rent',price:1200,lat:42.902,lng:-78.866,address:'Hospital street',facts:'Home',description:'Sample',expires_at:new Date(Date.now()+864e5).toISOString()}]:path.startsWith('/api/hospital-requests')?[{id:'20000000-0000-0000-0000-000000000001',status:'pending',action:'upsert',payload:h,note:'Please check the official source',author_id:'another-user'}]:[]};};
 w.HTMLElement.prototype.scrollIntoView=function(){};w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;};w.ResizeObserver=class{observe(){}};w.setInterval=()=>1;
 let geo=null;w.navigator.geolocation={getCurrentPosition:(ok,fail)=>geo(ok,fail)};Object.defineProperty(w,'isSecureContext',{value:true});
 const toasts=[];
 try{
  for(const file of ['neighborhood.js','listing-fields.js','app.js','workflow.js','getting-around.js','listing-extras.js','community.js','chatbot.js','hospitals.js','roles.js'])new vm.Script(await readFile(new URL('../public/'+file,import.meta.url),'utf8'),{filename:file}).runInContext(dom.getInternalVMContext());
  await w.appReady;await tick();
  const values=()=>[...q('#walk-origin').options].map(o=>o.value);
  assert.ok(values().includes('hospital/'+h.id+'/ed'),'access point is a walking origin');
  assert.deepEqual(values().slice(-2),['here','pin'],'location choices stay last');
  await w.HospitalUI.open(h.id);assert.match(q('#modal-body .access-points').textContent,/Emergency <b>entrance<\/b>/);assert.equal(q('#modal-body .access-points b b'),null,'names are escaped');
  [...q('#modal-body .access-points').querySelectorAll('button')].find(b=>b.textContent==='Start walking times here').click();assert.equal(q('#walk-origin').value,'hospital/'+h.id+'/ed');
  w.HospitalUI.form(h);assert.equal(q('#hospital-form .access-point [name=ap_level]').value,'1');
  q('#add-access-point').click();const rows=q('#hospital-form').querySelectorAll('.access-point');assert.equal(rows.length,2);
  const r=rows[1];r.querySelector('[name=ap_kind]').value='visitor_parking';r.querySelector('[name=ap_name]').value='Visitor garage';r.querySelector('[name=ap_lat]').value='42.902';r.querySelector('[name=ap_lng]').value='-78.865';r.querySelector('[name=ap_level]').value='P2';
  q('#hospital-form [name=note]').value='Adding the visitor garage entrance';q('#hospital-form').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();
  const sent=posts.at(-1).body.data;assert.equal(sent.access_points.length,2);assert.deepEqual(sent.access_points[1],{id:r.dataset.point,kind:'visitor_parking',name:'Visitor garage',lat:42.902,lng:-78.865,level:'P2',notes:''});assert.ok(!Object.keys(sent).some(k=>k.startsWith('ap_')));
  // Device location inside and outside the three-mile area.
  geo=ok=>ok({coords:{latitude:42.8990,longitude:-78.8670,accuracy:12}});q('#use-my-location').click();
  assert.equal(q('#walk-origin').value,'here');assert.equal(w.communityUI.origin().id,'here');assert.match(q('#cards').textContent,/from Your current location/);
  geo=ok=>ok({coords:{latitude:43.1,longitude:-78.8,accuracy:12}});q('#walk-origin').value='pin';q('#walk-origin').dispatchEvent(new w.Event('change'));q('#walk-origin').value='here';q('#walk-origin').dispatchEvent(new w.Event('change'));
  assert.equal(q('#walk-origin').value,'here','a far location keeps the previous origin');assert.equal(w.communityUI.origin().lat,42.899);
  geo=(ok,fail)=>fail({code:1});q('#walk-origin').value='campus-center';q('#walk-origin').dispatchEvent(new w.Event('change'));q('#use-my-location').click();assert.equal(q('#walk-origin').value,'campus-center','declined permission reverts');
 }finally{w.close();}
});
