// Getting around campus: "Where are you going?" in the Ask Nearby chat,
// closest parking / Metro Rail / bus / bike share to a destination, the
// in-app BNMC parking permit request form, and the staff list of requests.
// Loaded after app.js and workflow.js; uses their shared helpers and state.

const BNMC_HQ = { id: 'bnmc/640-ellicott', kind: 'building', name: 'BNMC — 640 Ellicott St', lat: CENTER[0], lng: CENTER[1], details: { website: 'https://bnmc.org/' } };
const LINKS = {
  nfta: { href: 'https://metro.nfta.com', text: 'NFTA Metro trip planner ↗' },
  reddy: { href: 'https://reddybikeshare.socialbicycles.com', text: 'Reddy Bikeshare ↗' },
  bnmc: { href: 'https://bnmc.org/transportation/', text: 'BNMC Transportation ↗' },
};
const NEEDS = ['Accessible space', 'EV charging', 'Carpool', 'Motorcycle'];
const SIGNUP_STATUS = { new: 'New', contacted: 'Contacted', assigned: 'Permit assigned', closed: 'Closed' };
let refPlaces = null, pendingDestination = null, destinationMarker = null, identity = null;

const metersBetween = (a, b) => {
  const r = x => x * Math.PI / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
};
const walkMinutes = m => Math.max(1, Math.round(m * 1.3 / 80));          // street detour, ~80 m per minute
const walkText = m => `${walkMinutes(m)} min walk`;
const nearest = (items, dest, n) => items.map(p => ({ p, m: metersBetween(dest, p) })).sort((a, b) => a.m - b.m).slice(0, n);

async function loadRefs() {
  if (refPlaces) return refPlaces;
  try { refPlaces = config.demo ? [] : await api('places-ref'); } catch { refPlaces = []; }
  if (!refPlaces.some(p => p.id === BNMC_HQ.id)) refPlaces.unshift(BNMC_HQ);
  return refPlaces;
}
async function me() {
  if (config.demo || !token) return null;
  if (identity && identity.token === token) return identity;
  try { identity = { ...(await api('me')), token }; } catch { identity = null; }
  return identity;
}

function chatEl(html, cls = 'bubble') {
  const div = document.createElement('div');
  div.className = cls;
  div.innerHTML = html;
  $('#chat').append(div);
  $('#chat').scrollTop = $('#chat').scrollHeight;
  return div;
}

// ---------------------------------------------------------------- chat entry
const baseAsk = ask;
ask = function (prompt) {
  const t = prompt.toLowerCase();
  const focus = /bike|bicycle|scooter|reddy|cycl/.test(t) ? 'bike'
    : /train|metro|rail|subway|\bbus\b|transit|nfta/.test(t) ? 'transit'
    : /park|garage|permit/.test(t) ? 'parking'
    : /where.*(go|going|headed|heading)|directions|get(ting)? (there|to)|commut|getting around|how do i get/.test(t) ? 'all' : null;
  if (!focus && pendingDestination && !/food|coffee|eat|lunch|event|apartment|room|condo|rent|housing|update|alert/.test(t)) {
    chatBubble(prompt, true);
    return lookupDestination(prompt.trim(), pendingDestination.focus);
  }
  if (!focus) return baseAsk(prompt);
  chatBubble(prompt, true);
  if (focus === 'parking' && /permit|subscri|sign ?up|apply|monthly/.test(t)) {
    const b = chatBubble('BNMC parking permits are requested here and handled by BNMC parking staff. I can also find the closest parking to where you’re going.');
    b.append(button('Request a BNMC parking permit', 'primary', () => parkingSignupForm()));
  }
  whereTo(focus);
};

function button(text, cls, onclick) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = cls; b.textContent = text; b.onclick = onclick;
  return b;
}

async function whereTo(focus) {
  pendingDestination = { focus };
  const refs = await loadRefs();
  const buildings = refs.filter(p => p.kind === 'building')
    .sort((a, b) => (a.id === BNMC_HQ.id ? -1 : b.id === BNMC_HQ.id ? 1 : a.name.localeCompare(b.name))).slice(0, 10);
  const b = chatEl(`<b>Where are you going?</b> Pick a campus building or type an address — I’ll show the closest ${focus === 'bike' ? 'bike share and racks' : focus === 'transit' ? 'Metro Rail and bus stops' : 'parking, Metro Rail and bike options'}.`);
  const chips = document.createElement('div');
  chips.className = 'suggestions dest-chips';
  for (const place of buildings) chips.append(button(place.name, '', () => chooseDestination(place, focus)));
  b.append(chips);
  const form = document.createElement('form');
  form.className = 'dest-form';
  form.innerHTML = '<input name="q" placeholder="Street address or place, e.g. 100 High St" aria-label="Destination address" maxlength="200" required><button class="outline">Find</button>';
  form.onsubmit = e => { e.preventDefault(); const q = form.elements.q.value.trim(); if (q) { chatBubble(q, true); lookupDestination(q, focus); } };
  b.append(form);
  $('#chat').scrollTop = $('#chat').scrollHeight;
}

async function lookupDestination(q, focus) {
  const refs = await loadRefs();
  const lower = q.toLowerCase();
  const building = refs.find(p => p.kind === 'building' && (p.name.toLowerCase().includes(lower) || lower.includes(p.name.toLowerCase())));
  if (building) return chooseDestination(building, focus);
  if (config.demo) { chatBubble('Address lookup works once the site is connected. In the demo, pick a campus building above.'); return; }
  const thinking = chatBubble('Looking that up…');
  try {
    const results = await api('geocode?q=' + encodeURIComponent(q));
    thinking.remove();
    if (!results.length) { chatBubble('I couldn’t find that near campus. Try a street address like “875 Ellicott St”, or pick a campus building.'); return; }
    if (results.length === 1) return chooseDestination({ name: results[0].label, lat: results[0].lat, lng: results[0].lng }, focus);
    const b = chatBubble('Which one did you mean?');
    const chips = document.createElement('div');
    chips.className = 'suggestions dest-chips';
    results.forEach(r => chips.append(button(r.label, '', () => chooseDestination({ name: r.label, lat: r.lat, lng: r.lng }, focus))));
    b.append(chips);
  } catch (err) { thinking.remove(); chatBubble(err.message); }
}

async function chooseDestination(dest, focus) {
  pendingDestination = null;
  const refs = await loadRefs();
  const far = metersBetween({ lat: CENTER[0], lng: CENTER[1] }, dest) > RADIUS * 1.5;
  const parkingSpots = listings.filter(l => l.status === 'approved' && l.category === 'parking');
  const sections = [];

  const parkingRow = ({ p, m }) => {
      const permit = /permit only/i.test(p.facts) || p.details?.access === 'Permit only';
      return `<li><a href="#" data-listing="${escape(p.id)}">${escape(p.title)}</a><span>${walkText(m)}${permit ? ' · <em>Permit only</em>' : ''}${price(p) && price(p) !== 'Rates set by operator' ? ' · ' + escape(price(p)) : ''}</span>
        <a class="walk-link" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&origin=${p.lat},${p.lng}&destination=${dest.lat},${dest.lng}&travelmode=walking">Walking directions ↗</a></li>`;
  };
  const parkingHtml = () => {
    const ours = nearest(parkingSpots.filter(p => p.bnmc_managed), dest, 3);
    const others = nearest(parkingSpots.filter(p => !p.bnmc_managed), dest, ours.length ? 2 : 3);
    if (!ours.length && !others.length) return '<p class="route-empty">No parking listings yet.</p>';
    return (ours.length ? `<p class="route-sub"><span class="bnmc-badge">BNMC lots</span> <a class="route-link" target="_blank" rel="noopener" href="https://bnmc.org/transportation/">BNMC Transportation ↗</a></p><ol class="route-list">${ours.map(parkingRow).join('')}</ol>` : '')
      + (others.length ? `<p class="route-sub">${ours.length ? 'Other parking nearby' : 'Parking nearby'} <small>· not managed by BNMC; the operator sets rates and rules</small></p><ol class="route-list">${others.map(parkingRow).join('')}</ol>` : '');
  };
  const transitHtml = () => {
    const rail = nearest(refs.filter(p => p.kind === 'rail'), dest, 1);
    const bus = nearest(refs.filter(p => p.kind === 'bus'), dest, 2);
    if (!rail.length && !bus.length) return `<p class="route-empty">No stations loaded yet. <a target="_blank" rel="noopener" href="${LINKS.nfta.href}">${LINKS.nfta.text}</a></p>`;
    return `<ul class="route-list">${rail.map(({ p, m }) => `<li><b>Metro Rail:</b> ${escape(p.name)}<span>${walkText(m)}</span></li>`).join('')}
      ${bus.map(({ p, m }) => `<li><b>Bus:</b> ${escape(p.name)}${p.details?.routes ? ` <small>routes ${escape(String(p.details.routes).replaceAll(';', ', '))}</small>` : ''}<span>${walkText(m)}</span></li>`).join('')}</ul>
      <a class="route-link" target="_blank" rel="noopener" href="${LINKS.nfta.href}">${LINKS.nfta.text}</a>`;
  };
  const bikeHtml = () => {
    const share = nearest(refs.filter(p => p.kind === 'bike_share'), dest, 2);
    const racks = nearest(refs.filter(p => p.kind === 'bike_parking'), dest, 1);
    if (!share.length && !racks.length) return `<p class="route-empty">No bike stations loaded yet. <a target="_blank" rel="noopener" href="${LINKS.reddy.href}">${LINKS.reddy.text}</a></p>`;
    return `<ul class="route-list">${share.map(({ p, m }) => `<li><b>Bike share:</b> ${escape(p.name)}<span>${walkText(m)}</span></li>`).join('')}
      ${racks.map(({ p, m }) => `<li><b>Park a bike:</b> ${escape(p.name)}<span>${walkText(m)}</span></li>`).join('')}</ul>
      <a class="route-link" target="_blank" rel="noopener" href="${LINKS.reddy.href}">${LINKS.reddy.text}</a>`;
  };
  const order = focus === 'bike' ? ['bike', 'transit', 'parking'] : focus === 'transit' ? ['transit', 'bike', 'parking'] : ['parking', 'transit', 'bike'];
  const titles = { parking: '🅿 Closest parking', transit: '🚇 Metro Rail & bus', bike: '🚲 Bikes' };
  const bodies = { parking: parkingHtml, transit: transitHtml, bike: bikeHtml };
  for (const key of order) sections.push(`<div class="route-section"><h4>${titles[key]}</h4>${bodies[key]()}</div>`);

  const site = dest.id === BNMC_HQ.id ? 'https://bnmc.org/' : dest.details?.website;
  const b = chatEl(`<b>Getting to ${escape(dest.name)}</b>${site && /^https?:\/\//.test(site) ? ` · <a class="route-link" target="_blank" rel="noopener" href="${escape(site)}">${dest.id === BNMC_HQ.id ? 'BNMC.org' : 'Website'} ↗</a>` : ''}${far ? '<p class="route-empty">That’s more than 3 miles from campus, so options may be limited.</p>' : ''}${sections.join('')}<small>Locations from OpenStreetMap and approved listings. No live space or arrival times.</small>`);
  b.querySelectorAll('[data-listing]').forEach(a => a.onclick = e => { e.preventDefault(); openDetail(a.dataset.listing); });
  const actions = document.createElement('div');
  actions.className = 'route-actions';
  actions.append(button('Request a BNMC parking permit', 'primary', () => parkingSignupForm(dest)));
  if (window.L && typeof map !== 'undefined' && map) actions.append(button('Show on the map', 'outline', () => showOnMap(dest)));
  actions.append(button('Somewhere else', 'outline', () => whereTo(focus)));
  b.append(actions);
  $('#chat').scrollTop = $('#chat').scrollHeight;
}

function showOnMap(dest) {
  category = 'parking';
  document.querySelectorAll('.category').forEach(b => b.classList.toggle('selected', b.dataset.category === 'parking'));
  render();
  if (destinationMarker) destinationMarker.remove();
  destinationMarker = L.marker([dest.lat, dest.lng], { title: dest.name, icon: L.divIcon({ className: '', html: '<div class="dest-pin">★</div>', iconSize: [28, 28], iconAnchor: [14, 14] }) })
    .addTo(map).bindPopup(`<b>${escape(dest.name)}</b><br>Your destination`);
  map.setView([dest.lat, dest.lng], 16);
  $('.explorer').scrollIntoView({ behavior: 'smooth' });
}

// ------------------------------------------------- parking permit request form
function parkingSignupForm(dest) {
  if (config.demo) { toast('Parking permit requests work once the site is connected to Supabase.'); return; }
  if (!token) { toast('Sign in first, then request your parking permit.'); signin(); return; }
  const bnmcLots = nearest(listings.filter(l => l.category === 'parking' && l.bnmc_managed), dest || { lat: CENTER[0], lng: CENTER[1] }, 20);
  modal(`<div class="eyebrow">BNMC PARKING</div><h2>Request a parking permit</h2>
    <p>BNMC parking staff review each request and follow up with you. Requesting doesn’t guarantee a space.</p>
    <form id="parking-form">
      <div class="form-grid"><label>Your name<input name="full_name" required maxlength="100" autocomplete="name"></label>
      <label>Where you work<input name="organization" required maxlength="120" placeholder="e.g. Roswell Park"></label></div>
      <label>Where you’re going<input name="destination" required maxlength="200" value="${escape(dest?.name || '')}"></label>
      ${bnmcLots.length ? `<label>Preferred BNMC lot<select name="preferred_lot"><option value="">No preference</option>${bnmcLots.map(({ p, m }) => `<option value="${escape(p.title)}">${escape(p.title)}${dest ? ' · ' + walkText(m) : ''}</option>`).join('')}</select></label>` : ''}
      <label>Permit type<select name="permit_type"><option value="monthly">Monthly</option><option value="flex">Flex</option><option value="daily">Daily</option></select></label>
      <div class="form-grid"><label>Usually arrive by<input name="arrive_by" type="time"></label>
      <label>Days per week<select name="days_per_week"><option value="">—</option>${[1, 2, 3, 4, 5, 6, 7].map(d => `<option${d === 5 ? ' selected' : ''}>${d}</option>`).join('')}</select></label></div>
      <div class="form-grid"><label>Start date<input name="start_date" type="date"></label>
      <label>Phone (optional)<input name="phone" type="tel" maxlength="40" autocomplete="tel"></label></div>
      <fieldset class="chips"><legend>Anything we should know?</legend>${NEEDS.map(n => `<label class="chip"><input type="checkbox" name="needs" value="${escape(n)}"><span>${escape(n)}</span></label>`).join('')}</fieldset>
      <label>Notes<textarea name="notes" maxlength="1000" placeholder="Shift times, carpool partners, accessibility needs…"></textarea></label>
      <button class="primary">Send request ↗</button><p class="form-error" role="alert"></p>
    </form>`);
  const form = $('#parking-form');
  form.onsubmit = async e => {
    e.preventDefault();
    const f = form.elements, err = form.querySelector('.form-error'), send = form.querySelector('button.primary');
    err.textContent = ''; send.disabled = true;
    const data = {
      full_name: f.full_name.value, organization: f.organization.value, destination: f.destination.value,
      arrive_by: f.arrive_by.value ? new Date('2000-01-01T' + f.arrive_by.value).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '',
      days_per_week: f.days_per_week.value ? Number(f.days_per_week.value) : null, start_date: f.start_date.value || null,
      phone: f.phone.value, notes: f.notes.value, preferred_lot: f.preferred_lot?.value || null, permit_type: f.permit_type.value, needs: [...form.querySelectorAll('[name=needs]:checked')].map(x => x.value),
    };
    try {
      await api('parking-signups', { method: 'POST', body: JSON.stringify(data) });
      $('#modal').close();
      toast('Request sent to BNMC parking staff. Track it under My submissions.');
    } catch (ex) { err.textContent = ex.message; } finally { send.disabled = false; }
  };
}

// ------------------------------------------------------ staff: parking requests
async function parkingRequestsScreen(filter = 'open') {
  const who = await me();
  if (!who?.parking_staff) { if (!token) signin(); else toast('Parking staff access is required.'); return; }
  let items;
  try { items = await api('parking-signups'); } catch (err) { toast(err.message); return; }
  const shown = filter === 'open' ? items.filter(i => i.status === 'new' || i.status === 'contacted') : items;
  modal(`<div class="eyebrow">PARKING STAFF</div><h2>Parking permit requests</h2>
    <div class="segmented"><button data-filter="open" class="${filter === 'open' ? 'on' : ''}">Open (${items.filter(i => i.status === 'new' || i.status === 'contacted').length})</button><button data-filter="all" class="${filter === 'all' ? 'on' : ''}">All (${items.length})</button></div>
    <div id="parking-items">${shown.length ? shown.map(i => `
      <article class="review-item" data-id="${escape(i.id)}">
        <div class="review-head"><span class="status-chip ${i.status === 'new' ? 'warn' : i.status === 'assigned' ? 'good' : i.status === 'closed' ? 'muted' : 'wait'}">${escape(SIGNUP_STATUS[i.status])}</span><small>${escape(new Date(i.created_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}</small></div>
        <h3>${escape(i.full_name)} · ${escape(i.organization)}</h3>
        <dl class="request-facts"><dt>Going to</dt><dd>${escape(i.destination)}</dd>
          ${i.arrive_by ? `<dt>Arrives</dt><dd>${escape(i.arrive_by)}${i.days_per_week ? `, ${escape(i.days_per_week)} days/week` : ''}</dd>` : ''}
          ${i.start_date ? `<dt>Starts</dt><dd>${escape(i.start_date)}</dd>` : ''}
          ${i.permit_type ? `<dt>Permit</dt><dd>${escape(i.permit_type[0].toUpperCase() + i.permit_type.slice(1))}</dd>` : ''}
          ${i.preferred_lot ? `<dt>Prefers</dt><dd>${escape(i.preferred_lot)}</dd>` : ''}
          ${i.needs?.length ? `<dt>Needs</dt><dd>${escape(i.needs.join(', '))}</dd>` : ''}
          ${i.phone ? `<dt>Phone</dt><dd>${escape(i.phone)}</dd>` : ''}</dl>
        ${i.notes ? `<p class="request-description">${escape(i.notes)}</p>` : ''}
        <div class="form-grid"><label>Status<select name="status">${Object.entries(SIGNUP_STATUS).map(([v, t]) => `<option value="${v}"${v === i.status ? ' selected' : ''}>${t}</option>`).join('')}</select></label><span></span></div>
        <label>Note to requester <span class="optional">they see this under My submissions</span><textarea name="staff_note" maxlength="1000" placeholder="e.g. Assigned to the Ellicott-Goodrich garage, starting Monday.">${escape(i.staff_note || '')}</textarea></label>
        <div class="review-actions"><button data-save>Save</button></div>
      </article>`).join('') : '<div class="empty">No open parking requests.</div>'}</div>`);
  document.querySelectorAll('.segmented [data-filter]').forEach(b => b.onclick = () => parkingRequestsScreen(b.dataset.filter));
  document.querySelectorAll('#parking-items [data-save]').forEach(b => b.onclick = async () => {
    const card = b.closest('[data-id]');
    b.disabled = true;
    try {
      await api('parking-signups/' + card.dataset.id, { method: 'PATCH', body: JSON.stringify({ status: card.querySelector('[name=status]').value, staff_note: card.querySelector('[name=staff_note]').value }) });
      toast('Saved.');
      parkingRequestsScreen(filter);
    } catch (err) { toast(err.message); b.disabled = false; }
  });
}

// Staff review gets a shortcut for parking staff
const baseReviewScreen = reviewScreen;
reviewScreen = async function (...args) {
  await baseReviewScreen(...args);
  const who = await me();
  if (!who?.parking_staff || !$('#modal').open || !$('#review-items')) return;
  const b = button('🅿 Parking permit requests', 'outline parking-shortcut', () => parkingRequestsScreen());
  $('#modal-body h2').after(b);
};

// My submissions shows the person's own parking requests
const baseMySubmissions = mySubmissions;
mySubmissions = async function (...args) {
  await baseMySubmissions(...args);
  if (config.demo || !token || !$('#my-items')) return;
  let mine = [];
  try { mine = await api('parking-signups?mine=1'); } catch { return; }
  if (!mine.length || !$('#my-items')) return;
  const section = document.createElement('section');
  section.className = 'my-parking';
  section.innerHTML = `<h3>Parking permit requests</h3>${mine.map(i => `<article class="review-item"><div class="review-head"><span class="status-chip ${i.status === 'assigned' ? 'good' : i.status === 'closed' ? 'muted' : 'wait'}">${escape(SIGNUP_STATUS[i.status])}</span><small>${escape(new Date(i.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }))} · ${escape(i.destination)}</small></div>${i.staff_note ? `<div class="reviewer-note"><b>BNMC parking</b>${escape(i.staff_note)}</div>` : ''}</article>`).join('')}`;
  $('#my-items').before(section);
};

window.parkingRequestsScreen = parkingRequestsScreen;
// #parking-requests links (from emails) are handled by workflow.js's router.
