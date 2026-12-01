import { createProfile } from './supabase-profile.mjs';
// Email sender: turns rows in public.notifications into Mailgun emails.
//
// Runs inside the web server process when MAILGUN_API_KEY, MAILGUN_DOMAIN,
// MAIL_FROM and NOTIFIER_KEY are all set. It talks to Supabase with the
// publishable key plus NOTIFIER_KEY, which the database only accepts for
// claim_email_batch() and record_email_result(). No service-role key.
//
// Each claim leases rows with backoff, so a crash mid-batch or two running
// containers (e.g. during a deploy) don't double-send. After 5 failed
// attempts, or once a notification is 7 days old, it stops retrying.

const categoryLabels = { housing: 'Places to live', food: 'Food & coffee', events: 'Events', parking: 'Parking' };

const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function notifierConfig(env = process.env) {
  const cfg = {
    supabaseUrl: env.SUPABASE_URL?.replace(/\/$/, ''),
    publishableKey: env.SUPABASE_PUBLISHABLE_KEY,
    notifierKey: env.NOTIFIER_KEY,
    mailgunKey: env.MAILGUN_API_KEY,
    mailgunDomain: env.MAILGUN_DOMAIN,
    mailgunBase: (env.MAILGUN_API_BASE || 'https://api.mailgun.net').replace(/\/$/, ''),
    from: env.MAIL_FROM,
    origin: (env.PUBLIC_ORIGIN || 'http://localhost:3080').replace(/\/$/, ''),
    intervalMs: Math.max(10000, Number(env.NOTIFIER_INTERVAL_MS) || 30000),
  };
  const missing = ['supabaseUrl', 'publishableKey', 'notifierKey', 'mailgunKey', 'mailgunDomain', 'from'].filter(k => !cfg[k]);
  return { ...cfg, enabled: env.DEMO_MODE !== 'true' && missing.length === 0, missing };
}

// One email per notification kind. Keep wording short: these go to phones.
export function buildEmail(n, origin) {
  const title = n.title || 'your listing';
  const category = categoryLabels[n.category] || 'listing';
  const link = path => origin + path;
  let subject, lines, cta;
  switch (n.kind) {
    case 'hospital_review':
      subject = 'Hospital directory review needed';
      lines = [n.message || 'A hospital suggestion or report needs independent review.'];
      cta = { text: 'Open hospital review', href: link('/#hospital-review') };
      break;
    case 'hospital_update':
      subject = 'Hospital directory request updated';
      lines = [n.message || 'Your hospital request has been reviewed.'];
      cta = { text: 'View your hospital requests', href: link('/#my-hospital-requests') };
      break;
    case 'review_needed':
      subject = `Review needed: ${title}`;
      lines = [`A ${category.toLowerCase()} submission is waiting for your review${n.revision > 1 ? ` (revision ${n.revision})` : ''}.`, `“${title}”`];
      cta = { text: 'Open the review queue', href: link('/#review') };
      break;
    case 'changes_requested':
      subject = `Changes requested: ${title}`;
      lines = [`A reviewer asked for changes before “${title}” can be published.`, n.message ? `Their note: ${n.message}` : null, 'Edit and resubmit it from My submissions.'];
      cta = { text: 'Open My submissions', href: link('/#submissions') };
      break;
    case 'rejected':
      subject = `Not approved: ${title}`;
      lines = [`“${title}” wasn’t approved for BNMC Nearby.`, n.message ? `Reviewer’s reason: ${n.message}` : null];
      cta = { text: 'Open My submissions', href: link('/#submissions') };
      break;
    case 'published':
      subject = `Published: ${title}`;
      lines = [`Good news — “${title}” is now live on the neighborhood map.`];
      cta = { text: 'See it on the map', href: link('/#listing=' + encodeURIComponent(n.listing_id || '')) };
      break;
    case 'search_match':
      subject = `New near campus: ${title}`;
      lines = [`A new ${category.toLowerCase()} listing matches one of your saved searches:`, `“${title}”`];
      cta = { text: 'View the listing', href: link('/#listing=' + encodeURIComponent(n.listing_id || '')) };
      break;
    case 'parking_signup':
      subject = 'New parking permit request';
      lines = ['Someone asked BNMC for a parking permit:', n.message ? `“${n.message}”` : null, 'Review it and update its status so they know where things stand.'];
      cta = { text: 'Open parking requests', href: link('/#parking-requests') };
      break;
    case 'report_received':
      subject = 'Problem report: ' + title;
      lines = ['A neighborhood listing has been reported. Review the details in the private administrator queue.'];
      cta = { text: 'Review reports', href: link('/#reports') }; break;
    case 'report_update':
      subject = 'Your problem report was updated';
      lines = [n.message || 'An administrator has updated your report.'];
      cta = { text: 'View my reports', href: link('/#my-reports') }; break;
    case 'listing_expiring':
      subject = 'Please reconfirm: ' + title;
      lines = ['Your listing expires within seven days. Confirm it is still available and request renewal from your dashboard. Renewal requires approval.'];
      cta = { text: 'Open My dashboard', href: link('/#submissions') }; break;
    default:
      return null;
  }
  lines = lines.filter(Boolean);
  const footer = n.kind === 'search_match'
    ? 'You saved this search on BNMC Nearby. Remove saved searches from the Saved tab to stop these emails.'
    : 'You’re receiving this because of your activity on BNMC Nearby.';
  const text = [...lines, '', `${cta.text}: ${cta.href}`, '', '—', footer].join('\n');
  const html = `<!doctype html><html><body style="margin:0;background:#f8f9f5;font-family:Helvetica,Arial,sans-serif;color:#203e38">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:28px 16px">
<table role="presentation" width="100%" style="max-width:520px;background:#ffffff;border:1px solid #e1e6dd;border-radius:10px" cellpadding="0" cellspacing="0">
<tr><td style="padding:22px 26px 6px;font-size:13px;letter-spacing:1.5px;font-weight:700;color:#245c49">BNMC NEARBY</td></tr>
<tr><td style="padding:6px 26px 4px;font-size:20px;font-weight:700;line-height:1.35">${escapeHtml(subject)}</td></tr>
${lines.map(l => `<tr><td style="padding:6px 26px;font-size:15px;line-height:1.6;color:#41544d">${escapeHtml(l)}</td></tr>`).join('\n')}
<tr><td style="padding:18px 26px 26px"><a href="${escapeHtml(cta.href)}" style="display:inline-block;background:#245c49;color:#ffffff;text-decoration:none;padding:12px 18px;border-radius:7px;font-weight:600;font-size:14px">${escapeHtml(cta.text)}</a></td></tr>
</table>
<p style="max-width:520px;font-size:12px;line-height:1.6;color:#718079;padding:12px 6px 0;margin:0">${escapeHtml(footer)}</p>
</td></tr></table></body></html>`;
  return { to: n.to, subject, text, html, tag: n.kind };
}

export async function sendMailgun(cfg, mail, fetchImpl = fetch) {
  const form = new URLSearchParams({ from: cfg.from, to: mail.to, subject: mail.subject, text: mail.text, html: mail.html, 'o:tag': mail.tag, 'o:tracking': 'no' });
  const res = await fetchImpl(`${cfg.mailgunBase}/v3/${encodeURIComponent(cfg.mailgunDomain)}/messages`, {
    method: 'POST',
    headers: { Authorization: 'Basic ' + Buffer.from('api:' + cfg.mailgunKey).toString('base64') },
    body: form,
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 200);
    throw Error(`Mailgun ${res.status}${detail ? ': ' + detail : ''}`);
  }
}

async function rpc(cfg, fn, body, fetchImpl) {
  const profile = cfg.profile ? await cfg.profile.headers(`/rest/v1/rpc/${fn}`, 'POST') : {};
  const res = await fetchImpl(`${cfg.supabaseUrl}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: cfg.publishableKey, 'Content-Type': 'application/json', ...profile },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  const text = await res.text();
  if (!res.ok) throw Error(`Supabase ${fn} ${res.status}`);
  return text ? JSON.parse(text) : null;
}

// One pass: claim, send, record. Returns counts (used by tests and logs).
export async function deliverOnce(cfg, { fetchImpl = fetch, log = console } = {}) {
  const batch = await rpc(cfg, 'claim_email_batch', { p_key: cfg.notifierKey, p_limit: 20 }, fetchImpl);
  let sent = 0, failed = 0;
  for (const n of batch || []) {
    let error = null;
    try {
      const mail = buildEmail(n, cfg.origin);
      if (!mail) throw Error('Unknown notification kind ' + n.kind);
      await sendMailgun(cfg, mail, fetchImpl);
      sent++;
    } catch (e) {
      error = e.message || 'send failed';
      failed++;
      log.warn?.(`email ${n.id} failed: ${error}`);
    }
    try { await rpc(cfg, 'record_email_result', { p_key: cfg.notifierKey, p_id: n.id, p_error: error }, fetchImpl); }
    catch (e) { log.warn?.(`could not record email ${n.id}: ${e.message}`); }
  }
  return { claimed: batch?.length || 0, sent, failed };
}

export function startNotifier(env = process.env, { log = console } = {}) {
  const cfg = { ...notifierConfig(env), profile: createProfile(env) };
  if (!cfg.enabled) {
    if (env.DEMO_MODE !== 'true') log.warn(`Email disabled; missing ${cfg.missing.join(', ')}`);
    return null;
  }
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const r = await deliverOnce(cfg, { log });
      if (r.claimed) log.log(`email: ${r.sent} sent, ${r.failed} failed`);
    } catch (e) { log.warn(`email pass failed: ${e.message}`); }
    finally { running = false; }
  };
  const timer = setInterval(tick, cfg.intervalMs);
  timer.unref?.();
  setTimeout(tick, 2000).unref?.();
  log.log(`Email sender on: every ${cfg.intervalMs / 1000}s via ${cfg.mailgunBase} (${cfg.mailgunDomain})`);
  return { stop: () => clearInterval(timer), tick };
}
