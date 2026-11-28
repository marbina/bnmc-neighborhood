// Category-specific listing fields — one definition shared by the browser
// (renders the form, builds the card text) and the server (validates and
// rebuilds the same text, so a tampered request can't change it).
// Loaded in the browser as a classic script and on the server via node:vm;
// both read globalThis.ListingFields.
(function (root) {
  const CATEGORIES = {
    housing: {
      label: 'Places to live',
      title: 'A bright one-bedroom near campus',
      description: 'What makes it a good home? Lease length, utilities, laundry, who it would suit…',
      types: [['rent', 'For rent'], ['room', 'Room for rent'], ['sale', 'For sale']],
      price: { label: t => t === 'sale' ? 'Asking price ($)' : 'Rent per month ($)', step: '1' },
      fields: [
        { name: 'bedrooms', label: 'Bedrooms', type: 'select', required: true, options: [['0', 'Studio'], ['1', '1'], ['2', '2'], ['3', '3'], ['4', '4+']] },
        { name: 'bathrooms', label: 'Bathrooms', type: 'select', required: true, options: [['1', '1'], ['1.5', '1.5'], ['2', '2'], ['3', '3+']] },
        { name: 'available', label: 'Available from', type: 'date' },
        { name: 'features', label: 'Features', type: 'checks', options: ['Furnished', 'Pets allowed', 'Parking included', 'Laundry in unit', 'Utilities included'] },
      ],
    },
    food: {
      label: 'Food & coffee',
      title: 'Allen Street Coffee Cart',
      description: 'What should people know? Specials, seating, how busy it gets, staff discounts…',
      types: [['coffee', 'Coffee & café'], ['restaurant', 'Restaurant'], ['bar', 'Bar & drinks'], ['bakery', 'Bakery & desserts'], ['food_truck', 'Food truck / cart'], ['grocery', 'Grocery & market'], ['food', 'Other food & drink']],
      price: null,   // restaurants and bars use a $–$$$$ price range instead of a dollar amount
      fields: [
        { name: 'serves', label: 'What do you serve?', type: 'text', required: true, max: 80, placeholder: 'Espresso, pastries, breakfast sandwiches' },
        { name: 'hours', label: 'Hours', type: 'text', required: true, max: 60, placeholder: 'Mon–Fri 7am–3pm' },
        { name: 'price_level', label: 'Price range', type: 'select', options: [['1', '$ · Inexpensive'], ['2', '$$ · Moderate'], ['3', '$$$ · Pricey'], ['4', '$$$$ · Fine dining']] },
        { name: 'features', label: 'Options', type: 'checks', options: ['Takeout', 'Dine-in', 'Delivery', 'Vegetarian options', 'Vegan options', 'Gluten-free options', 'Wi-Fi'] },
      ],
    },
    events: {
      label: 'Events',
      title: 'Lunchtime jazz on the plaza',
      description: 'What happens, who it’s for, and anything people should bring or know…',
      types: [['music', 'Music & arts'], ['talk', 'Talk or class'], ['health', 'Health & wellness'], ['community', 'Community & volunteering'], ['networking', 'Networking & career'], ['sports', 'Sports & fitness'], ['events', 'Other event']],
      price: { label: () => 'Ticket price ($) — 0 if free', step: '1' },
      fields: [
        { name: 'event_at', label: 'Starts', type: 'datetime-local', required: true, column: true },
        { name: 'venue', label: 'Venue or room', type: 'text', required: true, max: 80, placeholder: 'Innovation Center lobby' },
        { name: 'features', label: 'Good to know', type: 'checks', options: ['Registration required', 'Family friendly', 'Accessible venue', 'Food provided'] },
      ],
    },
    parking: {
      label: 'Parking',
      title: 'Covered spaces on Goodrich St',
      description: 'Access, entrance, permit process, height limits…',
      types: [['garage', 'Garage / ramp'], ['lot', 'Surface lot'], ['driveway', 'Private driveway or space'], ['street', 'Street parking'], ['parking', 'Other parking']],
      price: null,   // parking lists daily / flex / monthly rates instead of one price
      fields: [
        { name: 'rate_daily', label: 'Daily rate ($)', type: 'money', placeholder: 'optional' },
        { name: 'rate_flex', label: 'Flex rate ($)', type: 'money', placeholder: 'optional' },
        { name: 'rate_monthly', label: 'Monthly rate ($)', type: 'money', placeholder: 'optional' },
        { name: 'spaces', label: 'Spaces available', type: 'number', min: 1, max: 5000 },
        { name: 'hours', label: 'Hours', type: 'text', max: 60, placeholder: '24/7 or Mon–Fri 6am–8pm' },
        { name: 'features', label: 'Features', type: 'checks', options: ['Covered', 'EV charging', 'Accessible spaces', 'Monthly permits'] },
      ],
    },
  };
  const HOUSING_TYPES = CATEGORIES.housing.types;
  const def_ = category => CATEGORIES[category];
  const typesFor = category => CATEGORIES[category]?.types || [];
  const isType = (category, type) => typesFor(category).some(([v]) => v === type);
  // The category name itself is the "Other" type (and what older listings use).
  const typeLabel = (category, type) => (typesFor(category).find(([v]) => v === type) || [])[1] || '';

  // Keep only known fields with valid values. Throws on bad required input.
  function sanitize(category, details) {
    const def = CATEGORIES[category];
    if (!def) throw Error('Invalid category.');
    const src = details && typeof details === 'object' ? details : {};
    const out = {};
    for (const f of def.fields) {
      if (f.name === 'event_at') continue; // stored in its own column
      const v = src[f.name];
      const empty = v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
      if (empty) { if (f.required) throw Error('Please provide ' + f.label.toLowerCase().replace(/\?$/, '') + '.'); continue; }
      if (f.type === 'select') {
        if (!f.options.some(([value]) => value === String(v))) throw Error('Invalid ' + f.label.toLowerCase() + '.');
        out[f.name] = String(v);
      } else if (f.type === 'checks') {
        if (!Array.isArray(v) || v.some(x => !f.options.includes(x))) throw Error('Invalid ' + f.label.toLowerCase() + '.');
        out[f.name] = f.options.filter(o => v.includes(o));
      } else if (f.type === 'money') {
        const n = Number(v);
        if (!Number.isFinite(n) || n < 0 || n > 100000) throw Error('Invalid ' + f.label.toLowerCase().replace(' ($)', '') + '.');
        out[f.name] = Math.round(n * 100) / 100;
      } else if (f.type === 'number') {
        const n = Number(v);
        if (!Number.isInteger(n) || n < f.min || n > f.max) throw Error('Invalid ' + f.label.toLowerCase() + '.');
        out[f.name] = n;
      } else if (f.type === 'date') {
        if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || !Number.isFinite(Date.parse(v))) throw Error('Invalid ' + f.label.toLowerCase() + '.');
        out[f.name] = v;
      } else {
        if (typeof v !== 'string' || v.trim().length > f.max) throw Error('Please shorten ' + f.label.toLowerCase().replace(/\?$/, '') + '.');
        if (v.trim()) out[f.name] = v.trim();
        else if (f.required) throw Error('Please provide ' + f.label.toLowerCase().replace(/\?$/, '') + '.');
      }
    }
    return out;
  }

  // Build the card text from structured answers.
  function describe(category, listingType, d, price) {
    const parts = [];
    let unit;
    const list = a => (a || []);
    if (category === 'housing') {
      unit = listingType === 'sale' ? 'asking price' : listingType === 'room' ? '/ month · room' : '/ month';
      if (d.bedrooms !== undefined) parts.push(d.bedrooms === '0' ? 'Studio' : `${d.bedrooms === '4' ? '4+' : d.bedrooms} bed`);
      if (d.bathrooms) parts.push(`${d.bathrooms === '3' ? '3+' : d.bathrooms} bath`);
      if (d.available) parts.push('Available ' + new Date(d.available + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }));
      parts.push(...list(d.features));
    } else if (category === 'food') {
      unit = 'per person';
      if (listingType !== 'food') parts.push(typeLabel('food', listingType));
      parts.push(d.serves, d.hours, ...list(d.features));
    } else if (category === 'events') {
      unit = Number(price) === 0 ? 'entry' : 'per ticket';
      if (listingType !== 'events') parts.push(typeLabel('events', listingType));
      parts.push(d.venue, ...list(d.features));
    } else {
      unit = 'parking';
      if (listingType !== 'parking') parts.push(typeLabel('parking', listingType));
      if (d.spaces) parts.push(`${d.spaces} space${d.spaces === 1 ? '' : 's'}`);
      parts.push(d.hours, ...list(d.features));
    }
    let facts = parts.filter(Boolean).join(' · ');
    if (facts.length > 180) facts = facts.slice(0, 177).replace(/\s*·?\s*\S*$/, '') + '…';
    return { unit, facts: facts || CATEGORIES[category].label };
  }

  // OpenStreetMap opening_hours ("Mo-Fr 07:00-15:00; Sa 08:00-14:00") → "Mon–Fri 7am–3pm; Sat 8am–2pm"
  const DAYS = { Mo: 'Mon', Tu: 'Tue', We: 'Wed', Th: 'Thu', Fr: 'Fri', Sa: 'Sat', Su: 'Sun', PH: 'Holidays' };
  function clock(t) {
    let [h, m] = t.split(':').map(Number);
    if (h === 24 || (h === 0 && m === 0)) return 'midnight';
    const ap = h >= 12 ? 'pm' : 'am';
    h = h % 12 || 12;
    return h + (m ? ':' + String(m).padStart(2, '0') : '') + ap;
  }
  function prettyHours(s) {
    if (!s || typeof s !== 'string') return s;
    return s.replace(/\b(Mo|Tu|We|Th|Fr|Sa|Su|PH)\b/g, d => DAYS[d])
      .replace(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)-(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b/g, '$1–$2')
      .replace(/\b([01]?\d|2[0-4]):([0-5]\d)\s*-\s*([01]?\d|2[0-4]):([0-5]\d)\b/g, (_, a, b, c, d) => clock(a + ':' + b) + '–' + clock(c + ':' + d))
      .replace(/\boff\b/g, 'closed').replace(/\s*;\s*/g, '; ').replace(/,(?=\S)/g, ', ');
  }
  const websiteOf = l => { const c = l.details?.website || l.contact || ''; return /^https?:\/\//i.test(c) && !/openstreetmap\.org/i.test(c) ? c : ''; };
  const phoneOf = l => { const c = l.details?.phone || l.contact || ''; return /^\+?[0-9][0-9 ().-]{6,}$/.test(c) ? c : ''; };
  // $ inexpensive … $$$$ fine dining. Older listings with a typed price get a level from it.
  const LEVEL_NAMES = ['Inexpensive', 'Moderate', 'Pricey', 'Fine dining'];
  function priceLevel(l) {
    let n = Number(l.details?.price_level) || 0;
    if (!n && l.price != null && Number.isFinite(Number(l.price))) { const p = Number(l.price); n = p <= 12 ? 1 : p <= 25 ? 2 : p <= 50 ? 3 : 4; }
    return n >= 1 && n <= 4 ? '$'.repeat(n) + ' · ' + LEVEL_NAMES[n - 1] : '';
  }
  // Parking: "Daily $12 · Monthly $95", or what the lot offers when no amounts are entered yet.
  const money = n => '$' + (Number.isInteger(n) ? n : n.toFixed(2));
  function parkingRates(l) {
    const d = l.details || {};
    const rates = [['Daily', d.rate_daily], ['Flex', d.rate_flex], ['Monthly', d.rate_monthly]].filter(([, v]) => v !== undefined && v !== null && v !== '');
    if (rates.length) return rates.map(([k, v]) => `${k} ${money(Number(v))}`).join(' · ');
    if (l.bnmc_managed) return 'Daily, flex & monthly';
    if (l.price != null) return money(Number(l.price)) + (l.unit && l.unit !== 'parking' ? ' ' + l.unit : '');
    return 'Rates set by operator';
  }
  const BNMC_SITE = 'https://bnmc.org/transportation/';   // BNMC parking & transportation page
  const tinyHash = s => { let h = 0; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) | 0; return (h >>> 0).toString(36); };
  // Prepare a listing for display: readable hours, website/phone, and the fetched image when available.
  function enrich(l, demo) {
    const out = { ...l, facts: prettyHours(l.facts), website: websiteOf(l), phone: phoneOf(l) };
    const imageSite = l.category === 'parking' && l.bnmc_managed ? BNMC_SITE : out.website;
    if (l.category === 'parking' && l.bnmc_managed) out.website = BNMC_SITE;
    const mode = l.image_mode || 'auto';
    if (!demo && mode !== 'none' && (mode === 'custom' || (imageSite && (!l.image || l.image === '/placeholder.svg')))) {
      out.image = '/listing-image/' + l.id + '?v=' + tinyHash(mode + '|' + (mode === 'custom' ? l.image : imageSite));
    }
    return out;
  }

  const api = { CATEGORIES, HOUSING_TYPES, typesFor, isType, typeLabel, sanitize, describe, prettyHours, enrich, priceLevel, parkingRates };

  // ---------------------------------------------------------------- browser
  if (typeof document !== 'undefined') {
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const localDateTime = iso => { const d = new Date(iso); return Number.isFinite(d.getTime()) ? new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''; };

    function fieldHtml(f, value) {
      const req = f.required ? ' required' : '';
      const name = f.name === 'event_at' ? 'event_at' : 'd_' + f.name;
      if (f.type === 'select') {
        return `<label>${esc(f.label)}<select name="${name}"${req}>${f.required ? '' : '<option value="">—</option>'}${f.options.map(([v, t]) => `<option value="${esc(v)}"${String(value ?? '') === v ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
      }
      if (f.type === 'checks') {
        const chosen = Array.isArray(value) ? value : [];
        return `<fieldset class="chips"><legend>${esc(f.label)}</legend>${f.options.map(o => `<label class="chip"><input type="checkbox" name="${name}" value="${esc(o)}"${chosen.includes(o) ? ' checked' : ''}><span>${esc(o)}</span></label>`).join('')}</fieldset>`;
      }
      const attrs = f.type === 'number' ? ` min="${f.min}" max="${f.max}" step="1"` : f.type === 'money' ? ' min="0" max="100000" step="0.01"' : f.max ? ` maxlength="${f.max}"` : '';
      const v = f.type === 'datetime-local' ? localDateTime(value) : value ?? '';
      const inputType = f.type === 'money' ? 'number' : f.type;
      return `<label>${esc(f.label)}<input type="${inputType}" name="${name}"${attrs}${req} placeholder="${esc(f.placeholder || '')}" value="${esc(v)}"></label>`;
    }

    // Snapshot what's typed so switching category back and forth keeps it.
    function current(form) {
      const out = { details: {} };
      if (form.elements.price) out.price = form.elements.price.value;
      if (form.elements.listing_type) out.listing_type = form.elements.listing_type.value;
      if (form.elements.event_at) out.event_at = form.elements.event_at.value ? new Date(form.elements.event_at.value).toISOString() : '';
      for (const el of form.querySelectorAll('[name^="d_"]')) {
        const k = el.name.slice(2);
        if (el.type === 'checkbox') { out.details[k] = out.details[k] || []; if (el.checked) out.details[k].push(el.value); }
        else out.details[k] = el.value;
      }
      return out;
    }

    function render(form, seed) {
      const box = form.querySelector('#category-fields');
      const category = form.elements.category.value;
      const def = CATEGORIES[category];
      // Each category remembers its own answers; plain text shared by name
      // (e.g. Hours) carries over when switching.
      const prev = seed || current(form);
      form._byCategory = form._byCategory || {};
      if (!seed && form._lastCategory) form._byCategory[form._lastCategory] = prev.details;
      const values = { ...(seed ? seed.details : {}), ...(form._byCategory[category] || {}) };
      for (const [k, v] of Object.entries(prev.details)) if (values[k] === undefined && typeof v === 'string' && v && def.fields.some(f => f.name === k && f.type === 'text')) values[k] = v;
      form._lastCategory = category;
      const type = isType(category, prev.listing_type) ? prev.listing_type : (form._typeByCategory?.[category] || def.types[0][0]);
      form._typeByCategory = { ...(form._typeByCategory || {}), [category]: type };
      const price = prev.price ?? '';
      const short = def.fields.filter(f => f.type !== 'checks');
      const checks = def.fields.filter(f => f.type === 'checks');
      box.innerHTML = `
        <label>Type<select name="listing_type">${def.types.map(([v, t]) => `<option value="${v}"${v === type ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
        <div class="form-grid">
          ${def.price ? `<label>${esc(def.price.label(type))}<input name="price" type="number" min="0" max="100000000" step="${def.price.step}"${def.price.optional ? '' : ' required'} value="${esc(price)}"></label>` : ''}
          ${short.map(f => fieldHtml(f, f.name === 'event_at' ? prev.event_at : values[f.name])).join('')}
        </div>
        ${checks.map(f => fieldHtml(f, values[f.name])).join('')}
        <div class="card-preview" aria-live="polite"></div>`;
      form.elements.title.placeholder = def.title;
      form.elements.description.placeholder = def.description;
      form.elements.listing_type.onchange = () => { form._typeByCategory[category] = form.elements.listing_type.value; render(form); };
      box.oninput = box.onchange = e => { if (e.target.name !== 'listing_type') preview(form); };
      preview(form);
    }

    function collect(form) {
      const category = form.elements.category.value;
      const snap = current(form);
      const listing_type = snap.listing_type;
      if (!isType(category, listing_type)) throw Error('Please choose a type.');
      const details = sanitize(category, snap.details);
      const price = !def_(category).price || (snap.price === '' && def_(category).price.optional) ? null : Number(snap.price);
      const { unit, facts } = describe(category, listing_type, details, price);
      const data = {
        title: form.elements.title.value.trim(), category, listing_type, details, price, unit, facts,
        address: form.elements.address.value.trim(), lat: Number(form.elements.lat.value), lng: Number(form.elements.lng.value),
        description: form.elements.description.value.trim(), contact: form.elements.contact.value.trim(),
      };
      if (category === 'events') data.event_at = snap.event_at;
      return data;
    }

    function preview(form) {
      const el = form.querySelector('.card-preview');
      if (!el) return;
      try {
        const category = form.elements.category.value;
        const snap = current(form);
        const t = snap.listing_type;
        const p = Number(snap.price);
        const { unit, facts } = describe(category, t, sanitizeLoose(category, snap.details), p);
        const level = !def_(category).price;
        const noPrice = level || (snap.price === '' && def_(category).price.optional);
        const amount = category === 'parking' ? parkingRates({ details: sanitizeLoose(category, snap.details) }) : level ? (priceLevel({ category, details: snap.details }) || 'Price range not set') : noPrice ? 'Price not listed' : snap.price === '' ? '$—' : p === 0 ? 'Free' : '$' + p.toLocaleString('en-US');
        el.innerHTML = `<small>How it will appear</small><b>${esc(form.elements.title.value || form.elements.title.placeholder)}</b><span class="preview-price">${esc(amount)} <em>${noPrice ? '' : esc(unit)}</em></span><span class="preview-facts">${esc(facts)}</span>`;
      } catch { el.textContent = ''; }
    }
    // Preview shouldn't throw on half-filled forms.
    function sanitizeLoose(category, d) {
      const out = {};
      for (const f of CATEGORIES[category].fields) {
        const v = d[f.name];
        if (v === undefined || v === '' || (Array.isArray(v) && !v.length)) continue;
        out[f.name] = f.type === 'number' ? Number(v) : v;
      }
      return out;
    }

    api.form = { render, collect, preview };
  }

  root.ListingFields = api;
})(globalThis);
