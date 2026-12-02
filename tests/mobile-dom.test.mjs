import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {JSDOM} from 'jsdom';

test('phone controls: Filters panel with active count, Map/List switch, directory chips, short Post label',async()=>{
 const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
 const dom=new JSDOM(html,{url:'http://localhost:3087/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window,q=s=>w.document.querySelector(s),opened=[];
 w.AbortSignal.timeout=()=>undefined;
 w.fetch=async url=>({ok:true,json:async()=>String(url)==='/api/config'?{demo:true,chat:{enabled:false}}:[]});
 w.HTMLElement.prototype.scrollIntoView=function(){};w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;};w.ResizeObserver=class{observe(){}};w.setInterval=()=>1;
 const tick=async()=>{for(let i=0;i<20;i++)await new Promise(r=>setImmediate(r));};
 try{
  for(const file of ['neighborhood.js','listing-fields.js','app.js','workflow.js','getting-around.js','listing-extras.js','community.js','chatbot.js','hospitals.js','roles.js','mobile.js'])new vm.Script(await readFile(new URL('../public/'+file,import.meta.url),'utf8'),{filename:file}).runInContext(dom.getInternalVMContext());
  await w.appReady;await tick();await new Promise(r=>w.setTimeout(r,30));await tick();
  assert.equal(q('#post .post-short').textContent,'Add');assert.match(q('#post').getAttribute('aria-label'),/post a listing or suggest a place/);
  const filters=q('.filters-button');assert.ok(filters);assert.equal(filters.getAttribute('aria-expanded'),'false');
  filters.click();assert.ok(q('.explorer').classList.contains('filters-open'));assert.equal(filters.getAttribute('aria-expanded'),'true');
  q('#budget').value='1500';q('#budget').dispatchEvent(new w.Event('change',{bubbles:true}));q('#radius').selectedIndex=1;q('#radius').dispatchEvent(new w.Event('change',{bubbles:true}));
  assert.equal(q('.filters-count').textContent,'2');assert.equal(w.MobileUI.activeFilters(),2);
  const [mapBtn,listBtn]=w.document.querySelectorAll('.view-switch button');
  assert.ok(q('.explorer').classList.contains('show-map'));assert.equal(mapBtn.getAttribute('aria-pressed'),'true');
  listBtn.click();assert.ok(q('.explorer').classList.contains('show-list'));assert.ok(!q('.explorer').classList.contains('show-map'));
  w.HospitalUI={directory:g=>opened.push(g||'hospitals')};
  const chips=[...w.document.querySelectorAll('.map-chips button')];assert.deepEqual(chips.map(b=>b.textContent),['H Hospitals','Campus directory','Events calendar']);
  chips[0].click();chips[1].click();assert.deepEqual(opened,['hospitals','anchors']);
  assert.ok([...w.document.querySelectorAll('.filters-button,.view-switch,.map-chips')].every(e=>e.classList.contains('mobile-only')),'hidden on desktop by mobile.css');
 }finally{w.close();}
});
