// Listing extras: fetched images (logo tiles for icons), website / hours / phone
// on the detail view, staff image controls, and Metro Rail + bike share on the
// map when Parking is selected. Loaded after app.js, workflow.js and getting-around.js.

// Small or square icons get a neat logo tile instead of a stretched photo crop;
// a failed image falls back to the placeholder.
document.addEventListener('load', e => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.matches('.card-image, .detail-image') || !img.src.includes('/listing-image/')) return;
  const w = img.naturalWidth, h = img.naturalHeight;
  img.classList.toggle('logo-tile', w < 360 || h < 200 || (Math.abs(w - h) < w * 0.2 && w < 700));
}, true);
document.addEventListener('error', e => {
  const img = e.target;
  if (img instanceof HTMLImageElement && img.matches('.card-image, .detail-image') && !img.src.endsWith('/placeholder.svg')) img.src = '/placeholder.svg';
}, true);

const ACCESS_TONE = { 'Permit only': 'warn', 'Customers only': 'wait', Public: 'good' };

function detailFacts(l) {
  const d = l.details || {};
  const rows = [];
  if (d.hours) rows.push(['Hours', escape(ListingFields.prettyHours(d.hours))]);
  if (l.category === 'parking') {
    rows.push(['Managed by', l.bnmc_managed ? '<span class="bnmc-badge">BNMC lot</span>' : escape(d.operator ? d.operator + ' (not BNMC)' : 'Another operator (not BNMC)')]);
    if (d.access) rows.push(['Access', `<span class="status-chip ${ACCESS_TONE[d.access] || 'wait'}">${escape(d.access)}</span>${d.fee ? ' · ' + escape(d.fee) : ''}`]);
    if (d.spaces) rows.push(['Spaces', escape(d.spaces)]);
  }
  if (l.website && l.category === 'parking' && l.bnmc_managed) rows.push(['Permits & rates', `<a target="_blank" rel="noopener" href="${escape(l.website)}">BNMC Transportation ↗</a>`]);
  else if (l.website) rows.push(['Website', `<a target="_blank" rel="noopener" href="${escape(l.website)}">${escape(l.website.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''))} ↗</a>`]);
  if (l.phone) rows.push(['Phone', `<a href="tel:${escape(l.phone.replace(/[^\d+]/g, ''))}">${escape(l.phone)}</a>`]);
  if (d.source === 'openstreetmap') rows.push(['Source', '© <a target="_blank" rel="noopener" href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>']);
  return rows.length ? `<dl class="request-facts listing-facts">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>` : '';
}

const baseOpenDetail = openDetail;
openDetail = async function (id, ...rest) {
  baseOpenDetail(id, ...rest);
  const l = listings.find(x => x.id === id);
  const body = $('#modal-body');
  if (!l || !$('#modal').open) return;
  const block = document.createElement('div');
  block.innerHTML = detailFacts(l);
  const img = body.querySelector('.detail-image');
  (img || body.querySelector('h2')).after(block);
  if (img?.src.includes('/listing-image/')) {
    const credit = document.createElement('small');
    credit.className = 'image-credit';
    credit.textContent = l.image_mode === 'custom' ? 'Image chosen by BNMC staff' : 'Image from the business’s website';
    img.after(credit);
  }
  const who = await me();
  if (!who?.staff || !$('#modal').open) return;
  if (l.category === 'parking' && who.parking_staff) {
    const lot = document.createElement('label');
    lot.className = 'check-line image-controls';
    lot.innerHTML = `<b>Staff · parking</b><input type="checkbox" ${l.bnmc_managed ? 'checked' : ''}> Operated by BNMC`;
    body.append(lot);
    lot.querySelector('input').onchange = async e => {
      try {
        await api(`listings/${l.id}/managed`, { method: 'PATCH', body: JSON.stringify({ value: e.target.checked }) });
        await loadListings();
        toast(e.target.checked ? 'Marked as a BNMC lot.' : 'Marked as another operator’s lot.');
        openDetail(l.id);
      } catch (err) { toast(err.message); e.target.checked = !e.target.checked; }
    };
  }
  const controls = document.createElement('div');
  controls.className = 'image-controls';
  controls.innerHTML = `<b>Staff · listing image</b><div class="segmented">
      <button data-img="auto" class="${(l.image_mode || 'auto') === 'auto' ? 'on' : ''}">From website</button>
      <button data-img="none" class="${l.image_mode === 'none' ? 'on' : ''}">No image</button>
      <button data-img="custom" class="${l.image_mode === 'custom' ? 'on' : ''}">Use image link…</button></div>
      ${!l.website && (l.image_mode || 'auto') === 'auto' ? '<small>No website on this listing, so there’s nothing to fetch yet.</small>' : ''}`;
  body.append(controls);
  controls.querySelectorAll('[data-img]').forEach(b => b.onclick = async () => {
    let url = null;
    if (b.dataset.img === 'custom') {
      url = (prompt('Paste a https:// link to a PNG, JPEG, WebP or GIF image:') || '').trim();
      if (!url) return;
    }
    try {
      await api(`listings/${l.id}/image`, { method: 'PATCH', body: JSON.stringify({ mode: b.dataset.img, url }) });
      await loadListings();
      toast('Listing image updated.');
      openDetail(l.id);
    } catch (err) { toast(err.message); }
  });
};

// BNMC lots: badge on cards, their own pin style and a popup line.
const baseRender = render;
render = function (...args) {
  baseRender(...args);
  document.querySelectorAll('.card[data-id]').forEach(card => {
    const l = listings.find(x => x.id === card.dataset.id);
    if (l?.bnmc_managed && !card.querySelector('.bnmc-badge')) card.querySelector('.tag')?.insertAdjacentHTML('afterend', ' <span class="bnmc-badge">BNMC lot</span>');
  });
};

// Parking view: also show Metro Rail stations and bike share on the map.
const baseRenderMarkers = renderMarkers;
renderMarkers = function (items) {
  baseRenderMarkers(items);
  if (map && markers) {
    const ours = items.filter(l => l.bnmc_managed);
    markers.eachLayer(m => {
      const at = m.getLatLng?.();
      const l = at && ours.find(x => x.lat === at.lat && x.lng === at.lng);
      if (!l) return;
      m.setIcon(L.divIcon({ html: '<div class="marker parking bnmc"><span>P</span></div>', className: '', iconSize: [34, 34], iconAnchor: [17, 34] }));
      const popup = m.getPopup();
      if (popup && !String(popup.getContent()).includes('bnmc-badge')) popup.setContent(String(popup.getContent()).replace('</b>', '</b> <span class="bnmc-badge">BNMC lot</span>'));
    });
  }
  if (!map || category !== 'parking' || config.demo) return;
  loadRefs().then(refs => {
    if (category !== 'parking') return;
    for (const p of refs.filter(r => r.kind === 'rail' || r.kind === 'bike_share')) {
      if (metersBetween({ lat: CENTER[0], lng: CENTER[1] }, p) > RADIUS * 1.6) continue;
      L.marker([p.lat, p.lng], { icon: L.divIcon({ html: `<div class="ref-marker ${p.kind}">${p.kind === 'rail' ? 'M' : '🚲'}</div>`, className: '', iconSize: [22, 22], iconAnchor: [11, 11] }) })
        .addTo(markers).bindPopup(`<b>${escape(p.name)}</b><br><small>${p.kind === 'rail' ? 'Metro Rail' : 'Bike share'} · ${walkText(metersBetween({ lat: CENTER[0], lng: CENTER[1] }, p))} from BNMC</small>`);
    }
  });
};

// Distance filter: within 3 miles (default) or within 1 mile; remembered on this device.
(() => {
  const select = $('#radius');
  if (!select) return;
  const label = () => { const el = $('#radius-label'); if (el) el.textContent = RADII[searchRadius].replace(' miles', '-mile').replace(' mile', '-mile') + ' radius'; };
  select.value = String(searchRadius);
  label();
  select.onchange = () => {
    searchRadius = RADII[Number(select.value)] ? Number(select.value) : RADIUS;
    try { localStorage.setItem('nearby-radius', String(searchRadius)); } catch { /* private mode */ }
    label();
    render();
    window.fitSearchRadius?.();
  };
})();
