/* People & roles: general BNMC approvers manage who approves what.
   Contributors need no role: anyone signed in can submit; approvers review. */
(function(){
 'use strict';
 const q=s=>document.querySelector(s),e=escape;
 const CATS={housing:'Places to live',food:'Food & coffee',events:'Events',parking:'Parking'};
 const scope=a=>a.categories?.length?a.categories.map(c=>CATS[c]||c).join(', '):'General approver: all categories, hospitals, institutions and roles';
 const when=v=>v?new Date(v).toLocaleDateString('en-US',{timeZone:'America/New_York'}):'';
 const btn=(label,fn,cls='outline')=>{const b=document.createElement('button');b.type='button';b.className=cls;b.textContent=label;b.onclick=fn;return b;};
 const ACTIONS={approver_added:'added approver',approver_changed:'changed approver',contact_appointed:'appointed contact',contact_removed:'removed contact'};
 function personForm(a){
  const cats=a?.categories||[];
  return `<form id="role-form"><h3>${a?'Change '+e(a.display_name):'Add an approver'}</h3><p class="source-note">The person must have signed in to this site once with this email. Choose no categories for a general approver, who also manages hospitals, institutions and this screen.</p>
  <label>Sign-in email<input name="email" type="email" required maxlength="254" value="${e(a?.email||'')}" ${a?'readonly':''}></label>
  <label>Display name<input name="display_name" required maxlength="100" value="${e(a?.display_name||'')}"></label>
  <fieldset><legend>Reviews</legend>${Object.entries(CATS).map(([k,v])=>`<label class="check-line"><input type="checkbox" name="cat" value="${k}" ${cats.includes(k)?'checked':''}>${v}</label>`).join('')}<p class="source-note">None checked = general approver.</p></fieldset>
  <label class="check-line"><input type="checkbox" name="is_active" ${a?.is_active===false?'':'checked'}>Active</label>
  <p class="form-error" role="alert"></p><div class="community-actions"><button class="primary">${a?'Save changes':'Add approver'}</button>${a?'<button type="button" class="outline" id="role-cancel">Cancel</button>':''}</div></form>`;
 }
 async function open(){
  if(config.demo){toast('People and roles need the connected site.');return;}
  if(!token){toast('Sign in as a general approver.');signin();return;}
  let data;try{data=await api('people');}catch(err){toast(err.status===403||/approver/i.test(err.message)?'Only general approvers can manage people and roles.':err.message);return;}
  const generals=data.approvers.filter(a=>a.is_active&&!a.categories?.length).length;
  modal(`<div class="eyebrow">BNMC STAFF · GENERAL APPROVERS ONLY</div><h2>People and roles</h2>
  <p>Anyone signed in can post listings and suggest changes. <b>Approvers</b> review them before they are public. <b>Appointed contacts</b> look after one hospital or institution's entrance and parking pins; their suggestions are still reviewed.</p>
  ${generals<2?'<p class="source-note warn-note">Only one general approver is active. Add a second so suggestions you submit yourself can be reviewed, and so the site is never left without an administrator.</p>':''}
  <section class="hospital-section"><h3>Approvers</h3><div id="role-list">${data.approvers.map(a=>`<article class="review-item role-item" data-user="${e(a.user_id)}"><span class="status-chip ${a.is_active?'good':'warn'}">${a.is_active?'Active':'Inactive'}</span>${a.is_me?' <span class="status-chip">You</span>':''}<h3>${e(a.display_name)}</h3><p>${e(a.email||'')}<br>${e(scope(a))}</p><div class="community-actions"></div></article>`).join('')||'<p>No approvers.</p>'}</div></section>
  <section class="hospital-section" id="role-form-box">${personForm()}</section>
  <section class="hospital-section"><h3>Appointed contacts</h3>${data.contacts.length?data.contacts.map(c=>`<p><b>${e(c.display_name)}</b>${c.title?', '+e(c.title):''}${c.organization?', '+e(c.organization):''} · ${e(c.hospital||'')}<br><small>${e(c.email||'')}</small></p>`).join(''):'<p>None yet. Appoint a contact from a hospital or institution card (BNMC staff section).</p>'}</section>
  <details class="hospital-section"><summary>Recent role changes</summary>${data.recent.length?`<ul>${data.recent.map(r=>`<li>${e(when(r.created_at))} · ${e(r.actor||'Staff')} ${e(ACTIONS[r.action]||r.action)} ${e(r.detail?.name||'')}</li>`).join('')}</ul>`:'<p>No changes recorded yet.</p>'}</details>`);
  for(const a of data.approvers){const row=q(`[data-user="${a.user_id}"] .community-actions`);if(row)row.append(btn('Change',()=>edit(a)));}
  wire();
 }
 function edit(a){q('#role-form-box').innerHTML=personForm(a);wire(a);q('#role-form-box').scrollIntoView({behavior:'smooth',block:'start'});}
 function wire(a){
  const f=q('#role-form');q('#role-cancel')?.addEventListener('click',()=>{q('#role-form-box').innerHTML=personForm();wire();});
  f.onsubmit=async ev=>{ev.preventDefault();const b=f.querySelector('.primary');b.disabled=true;
   const body={email:f.elements.email.value.trim(),display_name:f.elements.display_name.value.trim(),categories:[...f.querySelectorAll('[name=cat]:checked')].map(x=>x.value),is_active:f.elements.is_active.checked};
   if(a?.is_me&&(!body.is_active||body.categories.length)&&!confirm('This removes your own general approver access. Continue?')){b.disabled=false;return;}
   try{await api('people',{method:'POST',body:JSON.stringify(body)});toast(a?'Approver updated.':'Approver added. Pending requests in their categories are now in their queue.');open();}
   catch(err){f.querySelector('.form-error').textContent=err.message;b.disabled=false;}};
 }
 window.RolesUI={open};
 (window.appReady||Promise.resolve()).then(()=>{if(location.hash==='#people')open();window.addEventListener('hashchange',()=>{if(location.hash==='#people')open();});});
})();
