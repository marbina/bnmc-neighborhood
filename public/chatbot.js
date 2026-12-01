/* Claude interprets preferences; server-validated database results supply every card. */
(function(){
 'use strict';
 let history=[],busy=false;
 const regularAsk=ask;
 const q=s=>document.querySelector(s);
 // Device or map-picked coordinates go only to this site's server, never to Anthropic.
 function chatBody(prompt){const o=window.communityUI?.origin?.()||{id:q('#walk-origin')?.value||'campus-center'};const b={message:prompt,history,radius:searchRadius,origin_id:o.id};if((o.id==='here'||o.id==='pin')&&Number.isFinite(o.lat))b.location={lat:o.lat,lng:o.lng};return b;}
 function reset(){history=[];q('#chat').replaceChildren();chatBubble('New conversation. What would you like to find around BNMC?');}
 ask=async function(prompt){
  if(busy)return;
  if(config.demo||!config.chat?.enabled)return regularAsk(prompt);
  busy=true;chatBubble(prompt,true);
  const pending=chatBubble('Searching current neighborhood listings…');pending.setAttribute('role','status');
  const submit=q('#chat-form button');submit.disabled=true;q('#chat-form').setAttribute('aria-busy','true');
  try{
   const response=await fetch('/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(chatBody(prompt)),signal:AbortSignal.timeout(30000)});
   const result=await response.json();if(!response.ok)throw Error(result.error||'The AI guide is temporarily unavailable.');
   pending.remove();const bubble=chatBubble(result.message);
   for(const item of result.listings||[]){
    const row=document.createElement('button');row.type='button';row.className='outline chat-listing';
    row.textContent=`${item.title} · ${item.category==='housing'&&item.price!=null?'$'+Number(item.price).toLocaleString():'View details'} · est. ${item.walking.minutes} min walk`;
    row.onclick=()=>{const listing=listings.find(l=>l.id===item.id);if(listing&&Neighborhood.active(listing)){openDetail(item.id);if(map)map.setView([listing.lat,listing.lng],16);}else toast('This listing has changed. Refresh the page to see current listings.');};bubble.append(row);
   }
   for(const hospital of result.hospitals||[]){const row=document.createElement('button');row.type='button';row.className='outline chat-listing';row.textContent=`${hospital.name} · est. ${hospital.walking.minutes} min walk`;row.onclick=()=>window.HospitalUI?.open(hospital.id);bubble.append(row);
    for(const a of (hospital.access_points||[]).slice(0,3)){const link=document.createElement('a');link.className='outline chat-listing access-link';link.target='_blank';link.rel='noopener noreferrer';const from=window.communityUI?.origin?.();link.href=`https://www.google.com/maps/dir/?api=1${from?`&origin=${from.lat},${from.lng}`:''}&destination=${Number(a.lat)},${Number(a.lng)}&travelmode=walking`;link.textContent=`${a.label||a.kind}: ${a.name}${a.level?' · level '+a.level:''} · est. ${a.walking.minutes} min walk`;bubble.append(link);}}
   if(result.notice){const note=document.createElement('small');note.textContent=result.notice;bubble.append(note);}
   // Preferences are kept as text, not trusted executable tool messages. No disk storage.
   const context=result.message+'\nSearch preferences: '+JSON.stringify(result.filters);
   history=[...history,{role:'user',content:prompt},{role:'assistant',content:context.slice(0,1500)}].slice(-6);
   while(history.reduce((n,m)=>n+m.content.length,0)>5500)history.splice(0,2);
  }catch(error){
   pending.remove();const bubble=chatBubble(error.name==='TimeoutError'?'The AI guide took too long. You can use the regular guide.':error.message);
   const fallback=document.createElement('button');fallback.type='button';fallback.className='outline';fallback.textContent='Try this in the regular guide';fallback.onclick=()=>regularAsk(prompt);bubble.append(fallback);
  }finally{busy=false;submit.disabled=false;q('#chat-form').removeAttribute('aria-busy');q('#chat').scrollTop=q('#chat').scrollHeight;}
 };
 (window.appReady||Promise.resolve()).then(()=>{
  const note=document.createElement('p');note.className='source-note chat-disclosure';
  note.textContent=config.chat?.enabled&&!config.demo?'AI-assisted search powered by Claude. Your chat text is sent to Anthropic. Avoid sharing personal or medical information. If you use your location, it is used only by this site to estimate walking times; it is not stored or sent to Anthropic. Searches use approved public listings; the guide cannot approve or publish.':'Listing-based guide. AI-assisted search is not enabled.';
  q('#chat-form').before(note);
  if(config.chat?.enabled&&!config.demo){
   const resetButton=document.createElement('button');resetButton.type='button';resetButton.className='text-button';resetButton.textContent='New conversation';resetButton.onclick=()=>{if(!busy)reset();};note.append(resetButton);
   q('#chat-input').maxLength=1000;
  }
 });
})();
