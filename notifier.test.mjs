import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEmail, deliverOnce, notifierConfig } from './notifier.mjs';

const env = { SUPABASE_URL: 'https://ref.supabase.co/', SUPABASE_PUBLISHABLE_KEY: 'pk', NOTIFIER_KEY: 'n'.repeat(64), MAILGUN_API_KEY: 'mgkey', MAILGUN_DOMAIN: 'mg.example.org', MAIL_FROM: 'BNMC Nearby <nearby@mg.example.org>', PUBLIC_ORIGIN: 'http://159.203.143.149:8081' };

test('email sender only starts when fully configured and not in demo mode', () => {
  assert.equal(notifierConfig(env).enabled, true);
  assert.equal(notifierConfig({ ...env, DEMO_MODE: 'true' }).enabled, false);
  assert.deepEqual(notifierConfig({ ...env, MAILGUN_API_KEY: '' }).missing, ['mailgunKey']);
  assert.equal(notifierConfig({ ...env, MAILGUN_API_BASE: 'https://api.eu.mailgun.net/' }).mailgunBase, 'https://api.eu.mailgun.net');
});

test('emails link to the right screen, carry reviewer notes and escape HTML', () => {
  const o = 'http://159.203.143.149:8081';
  const review = buildEmail({ kind: 'review_needed', title: 'Coffee cart', category: 'food', revision: 2, to: 'a@x' }, o);
  assert.match(review.subject, /Review needed: Coffee cart/);
  assert.match(review.text, /revision 2/);
  assert.match(review.text, /http:\/\/159\.203\.143\.149:8081\/#review/);
  const changes = buildEmail({ kind: 'changes_requested', title: '<b>Room</b>', message: 'Add hours & photo <script>', to: 'c@x' }, o);
  assert.match(changes.text, /Their note: Add hours & photo <script>/);
  assert.ok(!changes.html.includes('<script>') && changes.html.includes('&lt;script&gt;') && changes.html.includes('&lt;b&gt;Room'));
  assert.match(buildEmail({ kind: 'published', title: 'T', listing_id: 'L1' }, o).text, /#listing=L1/);
  assert.match(buildEmail({ kind: 'search_match', title: 'T', category: 'housing', listing_id: 'L2' }, o).text, /saved search/i);
  assert.equal(buildEmail({ kind: 'nope' }, o), null);
});

test('deliverOnce sends through Mailgun and records each result', async () => {
  const calls = [];
  const fakeFetch = async (url, opts) => {
    const body = opts.body instanceof URLSearchParams ? Object.fromEntries(opts.body) : JSON.parse(opts.body);
    calls.push({ url, headers: opts.headers, body });
    const json = v => new Response(JSON.stringify(v), { status: 200 });
    if (url.endsWith('/rpc/claim_email_batch')) return json([
      { id: 'n1', kind: 'published', title: 'Taco truck', to: 'c@example.com', listing_id: 'L1' },
      { id: 'n2', kind: 'rejected', title: 'Pop-up', message: 'Duplicate', to: 'bounce@example.com' },
    ]);
    if (url.endsWith('/messages')) return body.to.startsWith('bounce') ? new Response('Forbidden', { status: 403 }) : json({ id: '<m>' });
    if (url.endsWith('/rpc/record_email_result')) return new Response('', { status: 204 });
    throw Error('unexpected ' + url);
  };
  const result = await deliverOnce(notifierConfig(env), { fetchImpl: fakeFetch, log: { warn() {} } });
  assert.deepEqual(result, { claimed: 2, sent: 1, failed: 1 });
  const claim = calls[0];
  assert.equal(claim.url, 'https://ref.supabase.co/rest/v1/rpc/claim_email_batch');
  assert.equal(claim.headers.apikey, 'pk');
  assert.equal(claim.headers.Authorization, undefined, 'no user token or service key');
  const mail = calls.find(c => c.url.endsWith('/messages'));
  assert.equal(mail.url, 'https://api.mailgun.net/v3/mg.example.org/messages');
  assert.equal(mail.headers.Authorization, 'Basic ' + Buffer.from('api:mgkey').toString('base64'));
  assert.equal(mail.body.from, env.MAIL_FROM);
  assert.equal(mail.body['o:tracking'], 'no');
  assert.equal(mail.body['o:tag'], 'published');
  assert.match(mail.body.html, /See it on the map/);
  const records = calls.filter(c => c.url.endsWith('/rpc/record_email_result')).map(c => c.body);
  assert.deepEqual(records[0], { p_key: env.NOTIFIER_KEY, p_id: 'n1', p_error: null });
  assert.equal(records[1].p_id, 'n2');
  assert.match(records[1].p_error, /Mailgun 403/);
});
