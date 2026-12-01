import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {JSDOM} from 'jsdom';
const tick=async()=>{for(let i=0;i<20;i++)await new Promise(r=>setImmediate(r));};
test('hospital directory, walking origin, correction, report and staff queue share the existing UI',async()=>{
 const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
 const dom=new JSDOM(html,{url:'http://localhost:3084/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window,q=s=>w.document.querySelector(s),posts=[];
 const h={id:'10000000-0000-0000-0000-000000000001',revision:1,name:'Hospital <img src=x>',aliases:['Former Name'],address:'100 High Street',website:'https://example.org/',source_url:'https://example.org/contact',phone:'',lat:42.90124,lng:-78.86596,accessibility:{step_free:'unknown'},last_verified_at:new Date().toISOString()};
 const staff='00000000-0000-0000-0000-000000000002';
 w.sessionStorage.setItem('nearby-token','test-session');w.AbortSignal.timeout=()=>undefined;
 w.fetch=async(url,options={})=>{const path=String(url);if(options.method==='POST'){posts.push({path,body:JSON.parse(options.body)});return {ok:true,json:async()=>({id:'request',status:'approved'})};}return {ok:true,json:async()=>path==='/api/config'?{demo:false,chat:{enabled:false},hospital_directory:true}:path==='/api/me'?{staff:true,id:staff}:path==='/api/hospitals'?[h]:path==='/api/listings'?[{id:'home',title:'Home near hospital',category:'housing',status:'approved',listing_type:'rent',price:1200,lat:42.902,lng:-78.866,address:'Hospital street',facts:'Home',description:'Sample',expires_at:new Date(Date.now()+864e5).toISOString()}]:path.startsWith('/api/hospital-requests')?[{id:'20000000-0000-0000-0000-000000000001',status:'pending',action:'upsert',payload:h,note:'Please check the official source',author_id:'another-user'}]:[]};};
 w.HTMLElement.prototype.scrollIntoView=function(){};w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;};w.ResizeObserver=class{observe(){}};w.setInterval=()=>1;
 try{
  for(const file of ['neighborhood.js','listing-fields.js','app.js','workflow.js','getting-around.js','listing-extras.js','community.js','chatbot.js','hospitals.js','roles.js'])new vm.Script(await readFile(new URL('../public/'+file,import.meta.url),'utf8'),{filename:file}).runInContext(dom.getInternalVMContext());
  await w.appReady;await tick();assert.ok([...q('#walk-origin').options].some(o=>o.value==='hospital/'+h.id));
  q('#max-walk').value='10';q('#max-walk').dispatchEvent(new w.Event('change'));assert.ok(!q('#cards').textContent.includes('Home near hospital'));
  q('#walk-origin').value='hospital/'+h.id;q('#walk-origin').dispatchEvent(new w.Event('change'));assert.match(q('#cards').textContent,/Home near hospital/);
  await w.HospitalUI.directory();assert.match(q('#hospital-results').textContent,/Hospital <img/);assert.equal(q('#hospital-results img'),null);
  q('#hospital-search').value='Former Name';q('#hospital-search').dispatchEvent(new w.Event('input'));assert.ok(q('[data-hospital]'));
  await w.HospitalUI.open(h.id);assert.match(q('#modal-body').textContent,/Not known/);assert.equal(q('#modal-body img'),null);assert.ok(q('a[href="https://example.org/"]'));
  w.HospitalUI.form(h);q('#hospital-form [name=note]').value='Please check the official parking information';q('#hospital-form').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();assert.equal(posts.at(-1).body.action,'upsert');assert.equal(posts.at(-1).body.expected_revision,1);assert.equal(posts.at(-1).body.data.accessibility.step_free,'unknown');
  w.HospitalUI.report(h);q('#hospital-report [name=note]').value='The entrance information needs verification';q('#hospital-report').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();assert.equal(posts.at(-1).body.action,'report');
  await w.HospitalUI.queue(false);q('#hospital-queue [name=comment]').value='Verified the official website and building pin';q('#hospital-queue [name=verified]').checked=true;q('[data-decision=approve]').click();await tick();assert.equal(posts.at(-1).body.verified,true);assert.match(posts.at(-1).path,/\/review$/);
 }finally{w.close();}
});
