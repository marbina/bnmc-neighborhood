// Approval workflow screens: Staff review, My submissions, Updates.
// Loaded after app.js and uses its shared helpers ($, escape, api, modal,
// toast, price, postListing, openDetail, signin) and state (config, token,
// staff, listings, demoSubmissions). In demo mode everything stays in this
// browser's localStorage, exactly like the rest of the demo.

const STATUS = {
  pending: { label: 'In review', tone: 'wait' },
  changes_requested: { label: 'Changes requested', tone: 'warn' },
  approved: { label: 'Published', tone: 'good' },
  rejected: { label: 'Not approved', tone: 'bad' },
  withdrawn: { label: 'Withdrawn', tone: 'muted' },
};
const DECISION = { approve: 'Approved', reject: 'Rejected', request_changes: 'Asked for changes' };
const CATEGORY = { housing: 'Places to live', food: 'Food & coffee', events: 'Events', parking: 'Parking' };

const statusChip = s => { const x = STATUS[s] || { label: s, tone: 'muted' }; return `<span class="status-chip ${x.tone}">${escape(x.label)}</span>`; };
const when = iso => iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
const saveDemo = () => localStorage.setItem('nearby-submissions', JSON.stringify(demoSubmissions));

function historyList(entries) {
  if (!entries?.length) return '';
  return `<ol class="decision-history">${entries.map(d => `<li><b>${escape(d.approver || 'Reviewer')}</b> · ${escape(DECISION[d.decision] || d.decision)} <small>revision ${escape(d.revision)} · ${escape(when(d.created_at))}</small>${d.comment ? `<q>${escape(d.comment)}</q>` : ''}</li>`).join('')}</ol>`;
}

function requestDetails(l) {
  const osm = `https://www.openstreetmap.org/?mlat=${encodeURIComponent(l.lat)}&mlon=${encodeURIComponent(l.lng)}#map=18/${encodeURIComponent(l.lat)}/${encodeURIComponent(l.lng)}`;
  return `<dl class="request-facts">
    <dt>Address</dt><dd>${escape(l.address)} · <a href="${osm}" target="_blank" rel="noopener">check pin ↗</a></dd>
    <dt>Price</dt><dd>${escape(price(l) || 'Not listed')} ${l.price == null || l.category === 'food' || l.category === 'parking' ? '' : escape(l.unit)}</dd>
    <dt>Details</dt><dd>${escape(l.facts)}</dd>
    ${l.event_at ? `<dt>Event</dt><dd>${escape(when(l.event_at))}</dd>` : ''}
    <dt>Contact</dt><dd>${escape(l.contact)}</dd>
  </dl><p class="request-description">${escape(l.description)}</p>`;
}

// ---------------------------------------------------------------- Staff review
async function reviewScreen() {
  if (!config.demo && !staff) { if (!token) signin(); else toast('Approver access is required to review listings.'); return; }
  let queue;
  try {
    queue = config.demo
      ? demoSubmissions.filter(l => l.status === 'pending').map(l => ({ ...l, revision: l.revision || 1, approvals: 0, required_approvals: 1, history: l.history || [] }))
      : await api('review');
  } catch (err) { toast(err.message); return; }

  modal(`<div class="eyebrow">${config.demo ? 'BROWSER DEMO · NO STAFF AUTHENTICATION' : 'APPROVER QUEUE'}</div>
    <h2>A little care before it’s shared.</h2>
    <p>Verify the location, price, event date and contact before approving. Rejecting or asking for changes needs a note — the contributor sees it and gets an email.</p>
    <div id="review-items">${queue.length ? queue.map(l => `
      <article class="review-item" data-id="${escape(l.id)}" data-revision="${escape(l.revision)}">
        <div class="review-head"><span class="tag ${escape(l.category)}">${escape(CATEGORY[l.category] || l.category)}</span>
          <small>Revision ${escape(l.revision)} · submitted ${escape(when(l.submitted_at || l.created_at))} · ${escape(l.approvals)} of ${escape(l.required_approvals)} approval${l.required_approvals > 1 ? 's' : ''}</small></div>
        <h3>${escape(l.title)}</h3>
        ${requestDetails(l)}
        ${l.history.length ? `<details ${l.revision > 1 ? 'open' : ''}><summary>Review history (${l.history.length})</summary>${historyList(l.history)}</details>` : ''}
        ${l.category === 'parking' ? `<label class="check-line"><input type="checkbox" data-bnmc${/\bBNMC\b|Buffalo Niagara Medical/i.test(l.details?.operator || '') ? ' checked' : ''}> Operated by BNMC <span class="optional">BNMC lots are listed first and offered on permit requests</span></label>` : ''}
        <label>Note to contributor <span class="optional">required to reject or request changes</span><textarea maxlength="1000" placeholder="e.g. Please add opening hours, or move the pin to the building entrance."></textarea></label>
        <div class="review-actions">
          <button data-decision="approved">Approve</button>
          <button class="outline" data-decision="changes_requested">Request changes</button>
          <button class="reject" data-decision="rejected">Reject</button>
        </div>
      </article>`).join('') : '<div class="empty">You’re all caught up. Nothing is waiting for your review.</div>'}</div>`);

  document.querySelectorAll('#review-items .review-item').forEach(item => {
    item.querySelectorAll('[data-decision]').forEach(button => button.onclick = async () => {
      const status = button.dataset.decision;
      const textarea = item.querySelector('textarea');
      const comment = textarea.value.trim();
      if (status !== 'approved' && !comment) { textarea.focus(); toast('Add a note so the contributor knows what to do.'); return; }
      item.querySelectorAll('button').forEach(b => b.disabled = true);
      try {
        let result = status;
        if (config.demo) {
          const target = demoSubmissions.find(x => x.id === item.dataset.id);
          target.history = [...(target.history || []), { approver: 'Demo reviewer', decision: { approved: 'approve', rejected: 'reject', changes_requested: 'request_changes' }[status], comment: comment || null, revision: target.revision || 1, created_at: new Date().toISOString() }];
          target.status = status;
          saveDemo();
          listings = listings.filter(x => x.id !== target.id);
          if (status === 'approved') listings.push(target);
          render();
        } else {
          result = (await api('review/' + item.dataset.id, { method: 'PATCH', body: JSON.stringify({ status, comment, revision: Number(item.dataset.revision), bnmc_managed: Boolean(item.querySelector('[data-bnmc]')?.checked) }) })).status;
          await loadListings();
        }
        const told = config.demo ? '' : ' The contributor has been notified.';
        toast({ approved: 'Approved and published.', pending: 'Approval recorded — waiting on another approver.', rejected: 'Rejected.' + told, changes_requested: 'Changes requested.' + told }[result] || 'Decision recorded.');
        reviewScreen();
      } catch (err) {
        toast(err.message);
        item.querySelectorAll('button').forEach(b => b.disabled = false);
        if (/revised|no longer pending/i.test(err.message)) reviewScreen();
      }
    });
  });
  if (!config.demo || queue.length) organizeQueue(queue);
}

// ------------------------------------------------------------ Review inbox: groups, flags, bulk approve
// Groups the queue by category (with counts), sets aside food outside the shown area, flags likely
// duplicates and missing details, and lets staff approve a checked batch. Each item in a batch is
// approved through the same review_request step as a single approval (same checks and audit trail).
const inboxState = { group: 'all' };
function queueFlags(l, queue) {
  const flags = [];
  const norm = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const near = (a, b) => Number.isFinite(a.lat) && Number.isFinite(b.lat) && Math.abs(a.lat - b.lat) < 0.00045 && Math.abs(a.lng - b.lng) < 0.0006;
  if (!l.address || !Number.isFinite(Number(l.lat)) || !Number.isFinite(Number(l.lng))) flags.push('Missing address or pin');
  if (/^new place$/i.test(String(l.title || '').trim()) || String(l.title || '').trim().length < 3) flags.push('Placeholder name');
  const others = [...listings.filter(x => x.status === 'approved'), ...queue.filter(x => x.id !== l.id)];
  if (others.some(x => x.category === l.category && norm(x.title) === norm(l.title) && near(x, l))) flags.push('Possible duplicate');
  return flags;
}
function organizeQueue(queue) {
  const box = document.querySelector('#review-items');
  if (!box || !queue.length) return;
  const limit = config.food_radius_m || 0;
  const outside = l => limit && l.category === 'food' && Number.isFinite(Number(l.lat)) && distance(Number(l.lat), Number(l.lng)) > limit;
  const groupOf = l => outside(l) ? 'outside' : l.category;
  const meta = {};
  for (const l of queue) meta[l.id] = { group: groupOf(l), flags: queueFlags(l, queue) };
  const counts = { all: queue.filter(l => meta[l.id].group !== 'outside').length };
  for (const l of queue) counts[meta[l.id].group] = (counts[meta[l.id].group] || 0) + 1;
  const labels = { all: 'All in area', ...CATEGORY, outside: 'Food outside the area' };
  const order = ['all', 'food', 'parking', 'housing', 'events', 'outside'].filter(g => g === 'all' || counts[g]);
  if (!counts[inboxState.group]) inboxState.group = 'all';
  const bar = document.createElement('div');
  bar.className = 'inbox-bar';
  bar.innerHTML = `<div class="inbox-groups" role="tablist" aria-label="Review groups">${order.map(g => `<button type="button" role="tab" class="inbox-group" data-group="${g}" aria-selected="${g === inboxState.group}">${escape(labels[g] || g)} <span class="count">${counts[g] || 0}</span></button>`).join('')}</div>
    <p class="source-note inbox-note" hidden>Food and coffee farther than ${(limit / 1609.344).toFixed(1)} miles from campus are not shown on the map right now. They stay here, ready if the area is widened.</p>
    <div class="inbox-bulk"><label class="check-line"><input type="checkbox" id="inbox-all"> Select all shown</label><button type="button" class="primary" id="inbox-approve" disabled>Approve selected</button><span class="source-note">Items with a warning are not selected automatically.</span></div>`;
  box.before(bar);
  box.querySelectorAll('.review-item').forEach(item => {
    const m = meta[item.dataset.id]; if (!m) return;
    item.dataset.group = m.group;
    const head = item.querySelector('.review-head');
    const pick = document.createElement('label'); pick.className = 'check-line inbox-pick';
    pick.innerHTML = '<input type="checkbox" class="inbox-check"> <span class="visually-hidden">Select for batch approval</span>';
    head.prepend(pick);
    for (const f of m.flags) { const chip = document.createElement('span'); chip.className = 'status-chip warn'; chip.textContent = f; head.append(chip); }
    if (m.group === 'outside') { const chip = document.createElement('span'); chip.className = 'status-chip'; chip.textContent = 'Outside the area'; head.append(chip); }
  });
  const shown = () => [...box.querySelectorAll('.review-item')].filter(i => !i.hidden);
  const update = () => { const n = box.querySelectorAll('.review-item:not([hidden]) .inbox-check:checked').length; const b = bar.querySelector('#inbox-approve'); b.disabled = !n; b.textContent = n ? `Approve ${n} selected` : 'Approve selected'; };
  const show = g => {
    inboxState.group = g;
    bar.querySelectorAll('.inbox-group').forEach(b => b.setAttribute('aria-selected', String(b.dataset.group === g)));
    box.querySelectorAll('.review-item').forEach(i => { i.hidden = g === 'all' ? i.dataset.group === 'outside' : i.dataset.group !== g; });
    bar.querySelector('.inbox-note').hidden = g !== 'outside';
    bar.querySelector('#inbox-all').checked = false; box.querySelectorAll('.inbox-check').forEach(c => c.checked = false); update();
  };
  bar.querySelectorAll('.inbox-group').forEach(b => b.onclick = () => show(b.dataset.group));
  bar.querySelector('#inbox-all').onchange = e => { for (const i of shown()) { const c = i.querySelector('.inbox-check'); c.checked = e.target.checked && !meta[i.dataset.id]?.flags.length; } update(); };
  box.addEventListener('change', e => { if (e.target.classList.contains('inbox-check')) update(); });
  bar.querySelector('#inbox-approve').onclick = async () => {
    const picked = shown().filter(i => i.querySelector('.inbox-check').checked);
    if (!picked.length) return;
    const names = picked.slice(0, 12).map(i => '• ' + i.querySelector('h3').textContent).join('\n') + (picked.length > 12 ? `\n…and ${picked.length - 12} more` : '');
    if (!confirm(`Approve and publish ${picked.length} item${picked.length === 1 ? '' : 's'}?\n\n${names}\n\nEach is approved through the normal review step and logged under your name.`)) return;
    const button = bar.querySelector('#inbox-approve'); button.disabled = true; button.textContent = 'Approving…';
    try {
      let results;
      if (config.demo) {
        results = picked.map(i => { const t = demoSubmissions.find(x => x.id === i.dataset.id); if (t) { t.status = 'approved'; listings.push(t); } return { id: i.dataset.id, ok: true }; });
        saveDemo(); render();
      } else {
        results = (await api('review/bulk', { method: 'POST', body: JSON.stringify({ items: picked.map(i => ({ id: i.dataset.id, revision: Number(i.dataset.revision) })) }) })).results;
        await loadListings();
      }
      const ok = results.filter(r => r.ok).length, failed = results.length - ok;
      toast(`${ok} approved${failed ? ` · ${failed} skipped (still in the queue)` : ''}.`);
    } catch (err) { toast(err.message); }
    reviewScreen();
  };
  show(inboxState.group);
}

// ------------------------------------------------------------ My submissions
async function mySubmissions() {
  if (!config.demo && !token) { signin(); return; }
  let items;
  try {
    items = config.demo
      ? [...demoSubmissions].sort((a, b) => (b.created_at || '').localeCompare(a.created_at || '')).map(l => ({ ...l, revision: l.revision || 1, approval_decisions: l.history || [] }))
      : await api('requests');
  } catch (err) { toast(err.message); return; }

  modal(`<div class="eyebrow">YOUR CONTRIBUTIONS</div><h2>My submissions</h2>
    <p>Track each listing through review. If a reviewer asks for changes, edit it here and it goes back to them as a new revision.</p>
    <div id="my-items">${items.length ? items.map(l => {
      const decisions = [...(l.approval_decisions || [])].sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''));
      const note = [...decisions].reverse().find(d => d.decision !== 'approve' && d.comment);
      const editable = ['pending', 'changes_requested'].includes(l.status);
      const live = l.status === 'approved' && listings.find(x => x.request_id === l.id || x.id === l.id);
      return `<article class="review-item" data-id="${escape(l.id)}">
        <div class="review-head">${statusChip(l.status)}<small>${escape(CATEGORY[l.category] || l.category)} · revision ${escape(l.revision)} · ${escape(when(l.submitted_at || l.created_at))}</small></div>
        <h3>${escape(l.title)}</h3>
        <p class="request-description">${escape(l.address)}</p>
        ${note && ['changes_requested', 'rejected'].includes(l.status) ? `<div class="reviewer-note"><b>${l.status === 'rejected' ? 'Reviewer’s reason' : 'Reviewer asked'}</b>${escape(note.comment)}</div>` : ''}
        ${decisions.length ? `<details><summary>Review history (${decisions.length})</summary>${historyList(decisions)}</details>` : ''}
        <div class="review-actions">
          ${editable ? `<button data-act="edit">${l.status === 'changes_requested' ? 'Edit & resubmit' : 'Edit'}</button><button class="reject" data-act="withdraw">Withdraw</button>` : ''}
          ${live ? `<button class="outline" data-act="view" data-listing="${escape(live.id)}">View on map</button>` : ''}
        </div></article>`;
    }).join('') : '<div class="empty">You haven’t submitted anything yet.<br><button class="primary" id="first-post">＋ Post a listing</button></div>'}</div>`);

  $('#first-post')?.addEventListener('click', () => postListing());
  document.querySelectorAll('#my-items [data-act]').forEach(button => button.onclick = async () => {
    const id = button.closest('[data-id]').dataset.id;
    const item = items.find(x => x.id === id);
    if (button.dataset.act === 'edit') { postListing(item); return; }
    if (button.dataset.act === 'view') { $('#modal').close(); openDetail(button.dataset.listing); return; }
    if (!confirm(`Withdraw “${item.title}”? Reviewers will no longer see it.`)) return;
    try {
      if (config.demo) { demoSubmissions.find(x => x.id === id).status = 'withdrawn'; saveDemo(); }
      else await api('requests/' + id, { method: 'DELETE' });
      toast('Submission withdrawn.');
      mySubmissions();
    } catch (err) { toast(err.message); }
  });
}

// Called from app.js's listing form when editing an existing request.
function prefillListingForm(form, l) {
  for (const key of ['title', 'category', 'address', 'lat', 'lng', 'description', 'contact']) {
    if (form.elements[key] && l[key] !== undefined && l[key] !== null) form.elements[key].value = l[key];
  }
}

async function resubmitListing(existing, data) {
  if (config.demo) {
    const target = demoSubmissions.find(x => x.id === existing.id);
    Object.assign(target, data, { revision: (target.revision || 1) + 1, status: 'pending', submitted_at: new Date().toISOString() });
    saveDemo();
    toast(`Resubmitted as revision ${target.revision}.`);
  } else {
    const result = await api('requests/' + existing.id, { method: 'PATCH', body: JSON.stringify(data) });
    toast(`Resubmitted as revision ${result.revision}. Reviewers have been notified.`);
  }
  mySubmissions();
}

// ------------------------------------------------------------------- Updates
const UPDATE_TEXT = {
  review_needed: n => ['Review needed', n.message],
  changes_requested: n => ['Changes requested', n.message],
  rejected: n => ['Not approved', n.message],
  published: n => ['Your listing is live', n.message],
  search_match: n => ['New match for a saved search', n.message],
  parking_signup: n => ['New parking permit request', n.message],
};

async function updatesScreen() {
  if (!config.demo && !token) { signin(); return; }
  let items;
  try {
    items = config.demo
      ? demoSubmissions.flatMap(l => (l.history || []).map(h => ({ id: l.id + h.created_at, kind: { approve: 'published', reject: 'rejected', request_changes: 'changes_requested' }[h.decision], message: h.comment ? `${l.title}: ${h.comment}` : l.title, request_id: l.id, listing_id: l.id, created_at: h.created_at, seen: true }))).sort((a, b) => b.created_at.localeCompare(a.created_at))
      : await api('notifications');
  } catch (err) { toast(err.message); return; }

  modal(`<div class="eyebrow">UPDATES</div><h2>What’s new for you</h2>
    <p>${config.demo ? 'Demo updates come from reviews in this browser. Email is sent only when the site is connected to Supabase and Mailgun.' : 'These are also emailed to you.'}</p>
    <div id="update-items">${items.length ? items.map(n => {
      const [head, body] = (UPDATE_TEXT[n.kind] || (() => ['Update', n.message]))(n);
      return `<button class="update-item ${n.seen ? '' : 'unseen'}" data-kind="${escape(n.kind)}" data-listing="${escape(n.listing_id || '')}"><b>${escape(head)}</b>${body ? `<span>${escape(body)}</span>` : ''}<small>${escape(when(n.created_at))}</small></button>`;
    }).join('') : '<div class="empty">Nothing yet. Decisions on your submissions and saved-search matches will show up here.</div>'}</div>`);

  document.querySelectorAll('#update-items .update-item').forEach(b => b.onclick = () => {
    const kind = b.dataset.kind;
    if (kind === 'review_needed') reviewScreen();
    else if (kind === 'parking_signup') window.parkingRequestsScreen?.();
    else if (kind === 'changes_requested' || kind === 'rejected') mySubmissions();
    else if (b.dataset.listing && listings.some(l => l.id === b.dataset.listing)) { $('#modal').close(); openDetail(b.dataset.listing); }
    else mySubmissions();
  });

  const unseen = items.filter(n => !n.seen).map(n => n.id).slice(0, 50);
  if (!config.demo && unseen.length) {
    try { await api('updates/seen', { method: 'POST', body: JSON.stringify({ ids: unseen }) }); } catch { /* badge refreshes next poll */ }
  }
  refreshUpdateCount();
}

async function refreshUpdateCount() {
  const badge = $('#updates-count');
  if (config.demo || !token) { badge.classList.add('hidden'); return; }
  try {
    const n = (await api('notifications')).filter(x => !x.seen).length;
    badge.textContent = n > 9 ? '9+' : n;
    badge.classList.toggle('hidden', n === 0);
  } catch { badge.classList.add('hidden'); }
}

// ------------------------------------------------------------------- Routing
// Email links land on /#review, /#submissions or /#listing=<id>.
function handleHash() {
  const hash = location.hash.slice(1);
  if (!hash) return;
  history.replaceState(null, '', location.pathname + location.search);
  if (hash === 'review') reviewScreen();
  else if (hash === 'reports') window.communityUI?.reportsScreen(false);
  else if (hash === 'my-reports') window.communityUI?.reportsScreen(true);
  else if (hash === 'submissions') mySubmissions();
  else if (hash === 'parking-requests') window.parkingRequestsScreen?.();
  else if (hash.startsWith('listing=')) {
    const id = decodeURIComponent(hash.slice(8));
    if (listings.some(l => l.id === id)) openDetail(id);
    else toast('That listing is no longer available.');
  }
}

$('#updates').onclick = updatesScreen;
window.addEventListener('hashchange', handleHash);
(window.appReady || Promise.resolve()).then(() => {
  handleHash();
  refreshUpdateCount();
  setInterval(() => { if (!document.hidden) refreshUpdateCount(); }, 60000);
});
