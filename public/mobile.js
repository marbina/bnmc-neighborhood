/* Phone controls: Filters panel, Map/List switch and map chips. The elements are added once
   and only shown on narrow screens by mobile.css; desktop behaviour is unchanged. */
(function(){
 'use strict';
 const q=s=>document.querySelector(s);
 function relayout(){setTimeout(()=>{try{if(typeof map!=='undefined'&&map)map.invalidateSize();}catch{}},60);}

 // Short label on the Post button for phones (the click handler stays on the button).
 function postLabel(){const b=q('#post');if(!b||b.querySelector('.post-long'))return;const t=b.textContent.trim().replace(/^＋\s*/,'');b.textContent='';b.append('＋ ');const s=document.createElement('span');s.textContent='Add';s.className='post-short';const l=document.createElement('span');l.textContent=t.replace(/^Add\s*/,' ');l.className='post-long';b.append(s,l);b.setAttribute('aria-label','Add to the map: post a listing or suggest a place');}

 // 3. Filters: one button that opens the secondary filters and shows how many are active.
 function activeFilters(){
  let n=0;const v=id=>q('#'+id)?.value;
  if(v('housing-type')&&v('housing-type')!=='all')n++;
  if(v('radius')&&q('#radius').selectedIndex>0)n++;
  if(v('budget')&&v('budget')!=='0')n++;
  if(v('walk-origin')&&v('walk-origin')!=='campus-center')n++;
  const walk=q('.community-tools select:not(#walk-origin)');if(walk&&walk.selectedIndex>0)n++;
  if(q('.community-tools input[type=checkbox]:checked'))n++;
  return n;
 }
 function filters(){
  const row=q('.search-row'),explorer=q('.explorer');if(!row||!explorer||q('.filters-button'))return;
  const b=document.createElement('button');b.type='button';b.className='outline filters-button mobile-only';b.setAttribute('aria-expanded','false');b.setAttribute('aria-controls','filters-panel');
  b.innerHTML='Filters<span class="filters-count" aria-label="active filters"></span>';
  b.onclick=()=>{const open=explorer.classList.toggle('filters-open');b.setAttribute('aria-expanded',String(open));};
  row.insertBefore(b,row.children[1]||null);
  const update=()=>{b.querySelector('.filters-count').textContent=activeFilters()||'';};
  explorer.addEventListener('change',update);explorer.addEventListener('click',()=>setTimeout(update,0));update();
 }

 // 4. Map / List switch and quick chips over the map.
 function viewSwitch(){
  const explorer=q('.explorer'),layout=q('.results-layout');if(!explorer||!layout||q('.view-switch'))return;
  const sw=document.createElement('div');sw.className='view-switch mobile-only';sw.setAttribute('role','group');sw.setAttribute('aria-label','Show map or list');
  const mk=(label,mode)=>{const b=document.createElement('button');b.type='button';b.textContent=label;b.dataset.mode=mode;b.onclick=()=>set(mode);return b;};
  const set=mode=>{explorer.classList.toggle('show-map',mode==='map');explorer.classList.toggle('show-list',mode==='list');sw.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.mode===mode)));try{sessionStorage.setItem('nearby-view',mode);}catch{}if(mode==='map')relayout();};
  sw.append(mk('Map','map'),mk('List','list'));layout.before(sw);
  let start='map';try{start=sessionStorage.getItem('nearby-view')||'map';}catch{}set(start);
  // Tapping a listing from the map opens it as before; "View on map" from a list switches to the map.
  document.addEventListener('click',e=>{const t=e.target.closest?.('[data-show-on-map],.show-on-map');if(t)set('map');});
 }
 function chips(){
  const panel=q('#map-panel');if(!panel||q('.map-chips'))return;
  const row=document.createElement('div');row.className='map-chips mobile-only';row.setAttribute('aria-label','Directories');
  const chip=(label,fn)=>{const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=fn;return b;};
  row.append(chip('H Hospitals',()=>window.HospitalUI?.directory()),chip('Campus directory',()=>window.HospitalUI?.directory('anchors')),chip('Events calendar',()=>window.communityUI?.eventsCalendar?.()));
  panel.append(row);
 }

 function setup(){postLabel();filters();viewSwitch();chips();window.matchMedia?.('(max-width:700px)')?.addEventListener?.('change',relayout);}
 (window.appReady||Promise.resolve()).then(()=>setTimeout(setup,0));
 window.MobileUI={activeFilters};
})();
