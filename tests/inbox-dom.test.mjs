import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {JSDOM} from 'jsdom';
import {validateBulk,foodRadius} from '../server.mjs';

const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');

test('food radius setting and batch validation',()=>{
 assert.equal(foodRadius({}),483);assert.equal(foodRadius({FOOD_RADIUS_MILES:'0.5'}),805);assert.equal(foodRadius({FOOD_RADIUS_MILES:'50'}),483,'out-of-range values fall back to 0.3 mi');
 assert.deepEqual(validateBulk({items:[{id:uuid(1),revision:2,extra:'x'}]}),[{id:uuid(1),revision:2}]);
 for(const bad of [{},{items:[]},{items:[{id:'nope',revision:1}]},{items:[{id:uuid(1),revision:0}]},{items:[{id:uuid(1),revision:1},{id:uuid(1),revision:1}]},{items:Array.from({length:201},(_,i)=>({id:uuid(i),revision:1}))}])assert.throws(()=>validateBulk(bad));
});

test('review inbox groups by category, sets aside far food, flags problems, and approves a checked batch',async()=>{
 const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
 const dom=new JSDOM(html,{url:'http://localhost:3088/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window,q=s=>w.document.querySelector(s),posts=[];
 const item=(n,o)=>({id:uuid(n),revision:1,status:'pending',approvals:0,required_approvals:1,history:[],address:'1 Test St',lat:42.8965,lng:-78.8690,description:'d',facts:'f',contact:'c',details:{},...o});
 const queue=[item(1,{title:'Corner Cafe',category:'food'}),item(2,{title:'Deli <b>',category:'food'}),item(3,{title:'Far Diner',category:'food',lat:42.92,lng:-78.87}),item(4,{title:'New Place',category:'food'}),item(5,{title:'Lot A',category:'parking'}),item(6,{title:'Corner Cafe',category:'food',lat:42.89651})];
 w.sessionStorage.setItem('nearby-token','t');w.AbortSignal.timeout=()=>undefined;w.confirm=()=>true;
 w.fetch=async(url,o={})=>{const path=String(url);if(o.method==='POST'){posts.push({path,body:JSON.parse(o.body)});return {ok:true,json:async()=>({results:JSON.parse(o.body).items.map(i=>({id:i.id,ok:true,status:'approved'}))})};}
  return {ok:true,json:async()=>path==='/api/config'?{demo:false,chat:{enabled:false},food_radius_m:483}:path==='/api/me'?{staff:true,id:'s'}:path==='/api/review'?queue:[]};};
 w.HTMLElement.prototype.scrollIntoView=function(){};w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;};w.ResizeObserver=class{observe(){}};w.setInterval=()=>1;
 const tick=async()=>{for(let i=0;i<20;i++)await new Promise(r=>setImmediate(r));};
 try{
  for(const file of ['neighborhood.js','listing-fields.js','app.js','workflow.js','getting-around.js','listing-extras.js','community.js','chatbot.js','hospitals.js','roles.js','mobile.js'])new vm.Script(await readFile(new URL('../public/'+file,import.meta.url),'utf8'),{filename:file}).runInContext(dom.getInternalVMContext());
  await w.appReady;await tick();
  await w.reviewScreen();await tick();
  const groups=Object.fromEntries([...w.document.querySelectorAll('.inbox-group')].map(b=>[b.dataset.group,b.querySelector('.count').textContent]));
  assert.deepEqual(groups,{all:'5',food:'4',parking:'1',outside:'1'});
  const visible=()=>[...w.document.querySelectorAll('#review-items .review-item')].filter(i=>!i.hidden).map(i=>i.querySelector('h3').textContent);
  assert.ok(!visible().includes('Far Diner'),'far food is set aside');
  const chips=id=>[...w.document.querySelector(`[data-id="${id}"] .review-head`).querySelectorAll('.status-chip')].map(c=>c.textContent);
  assert.ok(chips(uuid(4)).includes('Placeholder name'));assert.ok(chips(uuid(1)).includes('Possible duplicate'));assert.ok(chips(uuid(6)).includes('Possible duplicate'));
  assert.equal(w.document.querySelector(`[data-id="${uuid(2)}"] h3 b`),null,'titles stay escaped');
  w.document.querySelector('[data-group=food]').click();
  q('#inbox-all').checked=true;q('#inbox-all').dispatchEvent(new w.Event('change'));
  assert.equal(q('#inbox-approve').textContent,'Approve 1 selected','only clean items are selected automatically');
  q('#inbox-approve').click();await tick();
  assert.deepEqual(posts.at(-1),{path:'/api/review/bulk',body:{items:[{id:uuid(2),revision:1}]}});
  w.document.querySelector('[data-group=outside]').click();assert.deepEqual(visible(),['Far Diner']);assert.ok(!q('.inbox-note').hidden);
  // "+ Add" chooser
  q('#post').click();await tick();
  const choices=[...w.document.querySelectorAll('.add-choice')];assert.deepEqual(choices.map(c=>c.querySelector('b').textContent),['Post a listing','Suggest a place']);
  assert.match(choices[0].title,/date or a price/);assert.match(choices[1].title,/permanent/);
 }finally{w.close();}
});

test('chat guide only suggests food within the food radius',async()=>{
 const {createChatbot}=await import('../chatbot.mjs');
 const row=(id,title,lat)=>({id,title,category:'food',listing_type:'restaurant',price:null,unit:'',address:'x',lat,lng:-78.8689,facts:'',description:'',event_at:null,event_end_at:null,accessibility:{},details:{},published_at:'2026-12-01T00:00:00Z',expires_at:null,is_published:true});
 const bot=createChatbot({env:{ANTHROPIC_API_KEY:'test'},sb:async p=>p.includes('/listings?')?[row(uuid(1),'Near Cafe',42.8975),row(uuid(2),'Far Cafe',42.9200)]:[],fetchImpl:async()=>({ok:true,json:async()=>({stop_reason:'tool_use',content:[{type:'tool_use',name:'search_neighborhood',input:{category:'food'}}]})})});
 const out=await bot.reply({message:'coffee nearby',radius:4828.032},{headers:{},socket:{remoteAddress:'127.0.0.1'}});
 assert.deepEqual(out.listings.map(l=>l.title),['Near Cafe']);
});
