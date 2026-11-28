import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {JSDOM} from 'jsdom';
const tick=async()=>{for(let i=0;i<15;i++)await new Promise(r=>setImmediate(r));};
test('Claude chat sends follow-up history, safely renders results, resets and offers fallback',async()=>{
 const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
 const data=JSON.parse(await readFile(new URL('../public/demo.json',import.meta.url),'utf8'));
 const dom=new JSDOM(html,{url:'http://localhost:3083/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window,q=s=>w.document.querySelector(s);const calls=[];let unavailable=false;
 w.AbortSignal.timeout=()=>undefined;
 w.fetch=async(url,options)=>{
  if(String(url)==='/api/chat'){
   calls.push(JSON.parse(options.body));
   return {ok:!unavailable,json:async()=>unavailable?{error:'AI is unavailable'}:{message:'I found one approved home.',filters:{budget:1500},notice:'Walking is estimated.',listings:[{id:data[0].id,title:'<img src=x onerror=alert(1)>',category:'housing',price:1200,walking:{minutes:8}}]}};
  }
  return {ok:true,status:200,json:async()=>String(url)==='/api/config'?{demo:false,chat:{enabled:true}}:String(url)==='/api/listings'?data:[]};
 };
 w.HTMLElement.prototype.scrollIntoView=function(){};w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;};w.ResizeObserver=class{observe(){}};w.setInterval=()=>1;
 try{
  for(const file of ['neighborhood.js','listing-fields.js','app.js','workflow.js','getting-around.js','listing-extras.js','community.js','chatbot.js'])new vm.Script(await readFile(new URL('../public/'+file,import.meta.url),'utf8'),{filename:file}).runInContext(dom.getInternalVMContext());
  await w.appReady;await tick();assert.match(q('.chat-disclosure').textContent,/sent to Anthropic/);
  const send=async text=>{q('#chat-input').value=text;q('#chat-form').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();};
  await send('Find apartments under $1500');assert.equal(calls.length,1);assert.equal(calls[0].history.length,0);assert.match(q('.chat-listing').textContent,/<img/);assert.equal(q('#chat img'),null);assert.equal(q('#chat-form button').disabled,false);
  await send('Only furnished ones');assert.equal(calls[1].history[0].content,'Find apartments under $1500');assert.match(calls[1].history[1].content,/budget/);
  q('.chat-disclosure button').click();await send('Parking');assert.equal(calls[2].history.length,0);
  unavailable=true;await send('Coffee');const fallback=[...q('#chat').querySelectorAll('button')].find(b=>b.textContent==='Try this in the regular guide');assert.ok(fallback);fallback.click();assert.match(q('#chat').textContent,/approved matches|No current approved/);assert.equal(calls.length,4);assert.equal(w.sessionStorage.getItem('nearby-chat'),null);
 }finally{w.close();}
});
