/* Business owners (migration 018): claim a listing, then propose hours, photo, website and phone.
   BNMC approvers check each claim and each update before anything changes publicly. */
(function(){
 'use strict';
 const q=s=>document.querySelector(s),e=escape;
 const CLAIMABLE=new Set(['food','parking']);
 let managed=new Set(),mine=null;
 const btn=(label,fn,cls='outline')=>{const b=document.createElement('button');b.type='button';b.className=cls;b.textContent=label;b.onclick=fn;return b;};
 const needSignin=()=>{if(config.demo){toast('Owner tools need the connected site.');return true;}if(!token){toast('Sign in first.');signin();return true;}return false;};
 async function loadManaged(){if(config.demo)return;try{managed=new Set(await api('owner/managed'));}catch{managed=new Set();}}
 async function loadMine(force){if(config.demo||!token)return [];if(!mine||force){try{mine=await api('owner/claims');}catch{mine=[];}}return mine;}

 // Badge on cards and in the detail view.
 function badge(){const s=document.createElement('span');s.className='owner-badge';s.textContent='✓ Owner-managed';s.title='The business keeps its hours, photo and website up to date; BNMC staff check each change.';return s;}
 function markCards(){document.querySelectorAll('.card[data-id]').forEach(card=>{if(managed.has(card.dataset.id)&&!card.querySelector('.owner-badge'))card.querySelector('.card-content h3')?.after(badge());});}

 // Detail view: claim, or update if you are the approved owner.
 async function detailExtras(id){
  const l=listings.find(x=>x.id===id);if(!l||!CLAIMABLE.has(l.category))return;
  const body=q('#modal-body');if(!body)return;
  const box=document.createElement('section');box.className='owner-box';
  if(managed.has(id))box.append(badge());
  body.append(box);
  const claims=await loadMine();const c=claims.find(x=>x.listing_id===id&&['approved','pending'].includes(x.status));
  if(c?.status==='approved'){box.append(text('p','You manage this listing.'),btn('Update hours, photo or website',()=>updateForm(l,c),'primary'));if(c.pending_update)box.append(text('p','Your last update is waiting for BNMC staff.','source-note'));}
  else if(c?.status==='pending')box.append(text('p','Your claim is waiting for BNMC staff to confirm it.','source-note'));
  else{const a=document.createElement('button');a.type='button';a.className='text-button owner-claim-link';a.textContent='Own or manage this business? Claim this page';a.onclick=()=>claimForm(l);box.append(a);}
 }
 function text(tag,t,cls){const n=document.createElement(tag);n.textContent=t;if(cls)n.className=cls;return n;}

 function claimForm(l){
  if(needSignin())return;
  modal(`<div class="eyebrow">CLAIM THIS PAGE</div><h2>${e(l.title)}</h2><p>Tell us who you are. BNMC staff will confirm with the business, usually by calling the number listed for it, before you can make changes.</p>
  <form id="claim-form"><label>Your name<input name="contact_name" required maxlength="100" autocomplete="name"></label><label>Your role <span class="optional">e.g. Owner, Manager</span><input name="role_title" maxlength="100"></label><label>Business phone <span class="optional">where staff can reach the business</span><input name="business_phone" type="tel" maxlength="40"></label><label>How can we confirm you manage it?<textarea name="evidence" required minlength="10" maxlength="1000" placeholder="e.g. I'm the owner; call the café at the number on the door and ask for Maria."></textarea></label><p class="form-error" role="alert"></p><button class="primary">Send claim</button></form>`);
  q('#claim-form').onsubmit=async ev=>{ev.preventDefault();const f=ev.currentTarget,b=f.querySelector('button');b.disabled=true;
   try{await api('listings/'+l.id+'/claim',{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(f)))});mine=null;q('#modal').close();toast('Claim sent. BNMC staff will confirm it and let you know.');}
   catch(err){f.querySelector('.form-error').textContent=err.message;b.disabled=false;}};
 }
 function updateForm(l,c){
  const cur=c.current||{};
  modal(`<div class="eyebrow">UPDATE YOUR LISTING</div><h2>${e(l.title)}</h2><p>Change only what is different. BNMC staff check updates before they appear.</p>
  <form id="owner-form"><label>Hours<input name="hours" maxlength="120" value="${e(cur.hours||'')}" placeholder="Mon–Fri 7am–3pm, Sat 8am–1pm"></label><label>Website<input name="website" type="url" maxlength="500" value="${e(cur.website||'')}" placeholder="https://"></label><label>Phone<input name="phone" type="tel" maxlength="40" value="${e(cur.phone||'')}"></label><label>Photo link <span class="optional">https:// link to a JPEG, PNG or WebP you have the right to use</span><input name="image_url" type="url" maxlength="500" value="${e(cur.image_url||'')}" placeholder="https://"></label><p class="form-error" role="alert"></p><button class="primary">Send for approval</button></form>`);
  q('#owner-form').onsubmit=async ev=>{ev.preventDefault();const f=ev.currentTarget,b=f.querySelector('button');
   const changes={};for(const k of ['hours','website','phone','image_url']){const v=f.elements[k].value.trim();if(v!==(cur[k]||''))changes[k]=v;}
   if(!Object.keys(changes).length){f.querySelector('.form-error').textContent='Nothing has changed.';return;}
   b.disabled=true;try{await api('owner/listings/'+l.id+'/update',{method:'POST',body:JSON.stringify(changes)});mine=null;q('#modal').close();toast('Sent. BNMC staff will check it and publish it.');}
   catch(err){f.querySelector('.form-error').textContent=err.message;b.disabled=false;}};
 }

 // Staff: owner claims and updates.
 const LABEL={hours:'Hours',website:'Website',phone:'Phone',image_url:'Photo link'};
 async function review(){
  if(needSignin())return;
  let data;try{data=await api('owner/review');}catch(err){toast(err.message);return;}
  modal(`<div class="eyebrow">BNMC STAFF</div><h2>Business owners</h2><p>Confirm each claim with the business itself (for example, call the number you find for it, not only the one given) before approving.</p>
  <section class="hospital-section"><h3>Claims waiting (${data.claims.length})</h3><div id="owner-claims">${data.claims.map(c=>`<article class="review-item" data-claim="${e(c.id)}"><span class="tag ${e(c.category)}">${e(CATEGORY[c.category]||c.category)}</span><h3>${e(c.title)}</h3><p>${e(c.address||'')}</p><dl class="owner-facts"><dt>Name</dt><dd>${e(c.contact_name)}${c.role_title?', '+e(c.role_title):''}</dd><dt>Sign-in email</dt><dd>${e(c.email||'')}</dd><dt>Business phone</dt><dd>${e(c.business_phone||'—')}</dd><dt>How to confirm</dt><dd>${e(c.evidence)}</dd></dl><label>Note <span class="optional">required to reject</span><textarea maxlength="1000"></textarea></label><div class="review-actions"></div></article>`).join('')||'<p>No claims waiting.</p>'}</div></section>
  <section class="hospital-section"><h3>Updates waiting (${data.updates.length})</h3><div id="owner-updates">${data.updates.map(u=>`<article class="review-item" data-update="${e(u.id)}"><span class="tag ${e(u.category)}">${e(CATEGORY[u.category]||u.category)}</span><h3>${e(u.title)}</h3><p class="source-note">From ${e(u.contact_name||'the owner')}</p><table class="owner-diff"><tr><th></th><th>Now</th><th>Proposed</th></tr>${Object.entries(u.changes).map(([k,v])=>`<tr><th>${e(LABEL[k]||k)}</th><td>${e(u.current?.[k]||'—')}</td><td><b>${e(v||'(remove)')}</b>${k==='image_url'&&v?`<br><a href="${e(v)}" target="_blank" rel="noopener noreferrer">Open the photo ↗</a> (check it shows this business and is suitable)`:''}</td></tr>`).join('')}</table><label>Note <span class="optional">required to reject</span><textarea maxlength="1000"></textarea></label><div class="review-actions"></div></article>`).join('')||'<p>No updates waiting.</p>'}</div></section>
  ${data.owners.length?`<details class="hospital-section"><summary>Current owners (${data.owners.length})</summary><div id="owner-list">${data.owners.map(o=>`<p data-owner="${e(o.id)}"><b>${e(o.title)}</b> · ${e(o.contact_name)} <small>${e(o.email||'')}</small> </p>`).join('')}</div></details>`:''}`);
  const act=(kind,id,item)=>async d=>{const note=item?.querySelector('textarea')?.value.trim()||'';if(d!=='approve'&&!note){const t=item?.querySelector('textarea');if(t)t.focus();toast('Add a note so the person knows why.');return;}
   try{await api(`owner/${kind}/${id}/review`,{method:'POST',body:JSON.stringify({decision:d,note})});toast(d==='approve'?'Approved.':d==='revoke'?'Owner access removed.':'Rejected. They have been notified.');await loadManaged();review();}catch(err){toast(err.message);}};
  document.querySelectorAll('[data-claim]').forEach(i=>{const go=act('claims',i.dataset.claim,i);i.querySelector('.review-actions').append(btn('Approve owner',()=>go('approve'),'primary'),btn('Reject',()=>go('reject'),'reject'));});
  document.querySelectorAll('[data-update]').forEach(i=>{const go=act('updates',i.dataset.update,i);i.querySelector('.review-actions').append(btn('Approve and publish',()=>go('approve'),'primary'),btn('Reject',()=>go('reject'),'reject'));});
  document.querySelectorAll('[data-owner]').forEach(p=>{const id=p.dataset.owner;p.append(btn('Remove owner',async()=>{const note=prompt('Why is this owner being removed? They will see this note.');if(!note||!note.trim())return;try{await api(`owner/claims/${id}/review`,{method:'POST',body:JSON.stringify({decision:'revoke',note:note.trim()})});toast('Owner access removed.');await loadManaged();review();}catch(err){toast(err.message);}},'outline'));});
 }

 function setup(){
  const baseDetail=openDetail;openDetail=function(id,...rest){const r=baseDetail(id,...rest);detailExtras(id);return r;};
  const baseRender=render;render=function(...args){const r=baseRender(...args);markCards();return r;};
  if(typeof UPDATE_TEXT==='object'){UPDATE_TEXT.owner_review=n=>['Business owner request',n.message];UPDATE_TEXT.owner_decision=n=>['Your business listing',n.message];}
  loadManaged().then(markCards);
  if(location.hash==='#owners')review();
 }
 (window.appReady||Promise.resolve()).then(()=>setTimeout(setup,0));
 window.OwnerUI={review,claimForm,updateForm,reload:async()=>{await loadManaged();mine=null;markCards();}};
})();
