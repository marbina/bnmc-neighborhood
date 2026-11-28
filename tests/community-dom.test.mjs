import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {JSDOM} from 'jsdom';
const tick=async()=>{for(let i=0;i<8;i++)await new Promise(r=>setImmediate(r));};

test('forms, calendar, guide, report triage and renewal dashboard work together in demo',async()=>{
 const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
 const data=JSON.parse(await readFile(new URL('../public/demo.json',import.meta.url),'utf8'));
 const future=new Date(Date.now()+864e5).toISOString();
 data.push({id:'expired-example',title:'Expired apartment must stay hidden',category:'housing',listing_type:'rent',price:500,lat:42.8963,lng:-78.8689,facts:'Old',description:'Old listing',address:'Old address',status:'approved',expires_at:new Date(Date.now()-1000).toISOString()});
 const dom=new JSDOM(html,{url:'http://localhost:3083/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window;const q=s=>w.document.querySelector(s);
 w.fetch=async url=>({ok:true,status:200,json:async()=>String(url)==='/api/config'?{demo:true}:String(url)==='/demo.json'?structuredClone(data):[]});
 w.HTMLElement.prototype.scrollIntoView=function(){};
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;};
 w.confirm=()=>true;w.ResizeObserver=class{observe(){}};w.setInterval=()=>1;
 const scripts=['neighborhood.js','listing-fields.js','app.js','workflow.js','getting-around.js','listing-extras.js','community.js'];
 try{
 for(const file of scripts)new vm.Script(await readFile(new URL('../public/'+file,import.meta.url),'utf8'),{filename:file}).runInContext(dom.getInternalVMContext());
 await w.appReady;await tick();
 assert.ok(q('.community-tools'));assert.ok(!q('#cards').textContent.includes('Expired apartment'));
 assert.equal(q('[data-view=submissions]').textContent,'My dashboard');
 q('#calendar-open').click();await tick();assert.match(q('#modal-body').textContent,/Events calendar/);assert.equal(q('.calendar-grid').querySelectorAll('.weekday').length,7);assert.ok(q('[data-ics]'),'calendar export action available');
 // Guide handles combined filters from actual listing data.
 q('#modal').close();q('#assistant-launch').click();q('#chat-input').value='Furnished apartment under $1500 within 15 minutes walk, step-free';q('#chat-form').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();assert.match(q('#chat').textContent,/approved matches/);assert.match(q('#chat').textContent,/contributor-reported/);
 // A problem report becomes a private admin task, not instant removal.
 await w.communityUI.reportForm(data[0]);q('#problem-form [name=detail]').value='The availability information is no longer accurate.';q('#problem-form').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();assert.equal(JSON.parse(w.localStorage.getItem('nearby-problem-reports')).length,1);
 await w.communityUI.adminDashboard();await tick();assert.match(q('#modal-body').textContent,/Open reports/);
 await w.communityUI.reportsScreen(false);q('[name=resolution]').value='We verified that the listing is no longer available.';q('[name=hide]').checked=true;q('[data-save-report]').click();await tick();assert.equal(JSON.parse(w.localStorage.getItem('nearby-problem-reports'))[0].status,'resolved');assert.equal(JSON.parse(w.localStorage.getItem('nearby-unavailable'))[0],data[0].id);
 // Contributor dashboard can queue renewal but does not auto-approve it.
 q('#modal').close();q('[data-view=submissions]').click();await tick();assert.match(q('#modal-body').textContent,/Your published listings/);q('[data-owned-action=renew]').click();await tick();const submitted=JSON.parse(w.localStorage.getItem('nearby-submissions'));assert.equal(submitted[0].status,'pending');assert.equal(submitted[0].supersedes_listing_id,'demo-1');
 // Accessibility fields are collected without trusting client verification flags.
 const chain={setView(){return this;},addTo(){return this;},on(){return this;},invalidateSize(){},setLatLng(){}};
 w.L={map:()=>({...chain}),tileLayer:()=>({...chain}),circle:()=>({...chain}),circleMarker:()=>({...chain})};
 q('#modal').close();q('#post').click();assert.ok(q('[name=access_step_free]'));assert.equal(q('[name=access_step_free]').value,'unknown');q('[name=access_step_free]').value='yes';q('[name=title]').value='Accessible demo room';q('[name=address]').value='640 Ellicott';q('[name=description]').value='Sample apartment for the workflow';q('[name=contact]').value='demo@example.com';q('[name=price]').value='1200';q('[name=d_bedrooms]').value='1';q('[name=d_bathrooms]').value='1';q('#post-form').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();const last=JSON.parse(w.localStorage.getItem('nearby-submissions')).at(-1);assert.equal(last.accessibility.step_free,'yes');assert.equal(last.accessibility.accessible_parking,'unknown');
 }finally{w.close();}
});
