import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isPrivateAddress, findImageCandidates, sniffImage, safeFetch, createImageService } from './media.mjs';

const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(400, 1)]);

test('private and internal addresses are refused', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.9', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '224.0.0.1'])
    assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ['8.8.8.8', '151.101.1.69', '2606:4700::6810:84e5']) assert.equal(isPrivateAddress(ip), false, ip);
});

test('finds share image first, then the largest icon, never SVG', () => {
  const html = `<head><link rel="icon" href="/f16.png" sizes="16x16"><link rel="apple-touch-icon" sizes="180x180" href="/apple.png">
    <meta content="/share.jpg?x=1&amp;y=2" property="og:image"><meta name="twitter:image" content="https://cdn.example/t.webp">
    <link rel="icon" href="/logo.svg"></head>`;
  assert.deepEqual(findImageCandidates(html, 'https://cafe.example/menu/').map(c => [c.url, c.kind]), [
    ['https://cafe.example/share.jpg?x=1&y=2', 'photo'], ['https://cdn.example/t.webp', 'photo'],
    ['https://cafe.example/apple.png', 'icon'], ['https://cafe.example/f16.png', 'icon'], ['https://cafe.example/favicon.ico', 'icon']]);
});

test('only real raster images are accepted', () => {
  assert.equal(sniffImage(PNG), 'image/png');
  assert.equal(sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')), null);
  assert.equal(sniffImage(Buffer.from('<html>not an image</html>')), null);
});

test('safeFetch blocks localhost directly and via redirects', async () => {
  const srv = http.createServer((req, res) => { if (req.url === '/hop') { res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' }); return res.end(); } res.end('ok'); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + srv.address().port;
  try {
    await assert.rejects(safeFetch(base + '/', { maxBytes: 1000, accept: '*/*' }));
    await assert.rejects(safeFetch('http://localhost/', { maxBytes: 1000, accept: '*/*' }));
    await assert.rejects(safeFetch('file:///etc/passwd', { maxBytes: 1000, accept: '*/*' }));
    // even when the first hop is allowed (tests), a redirect must be checked again
    const calls = [];
    const fakeFetch = async (u, o) => { calls.push(u); return fetch(u, o); };
    await assert.rejects(safeFetch(base + '/hop', { maxBytes: 1000, accept: '*/*', allowPrivate: false, fetchImpl: fakeFetch }));
    assert.equal(calls.length, 0, 'never connected to the private address');
  } finally { await new Promise(r => srv.close(r)); }
});

test('image service: fetches, caches, honours staff choices, falls back cleanly', async () => {
  const photo = readFileSync(process.env.TEST_PHOTO || '/dev/null').length ? readFileSync(process.env.TEST_PHOTO) : PNG;
  let hits = 0;
  const site = http.createServer((req, res) => {
    hits++;
    if (req.url === '/') { res.setHeader('Content-Type', 'text/html'); return res.end('<html><head><meta property="og:image" content="/share.png"></head></html>'); }
    if (req.url === '/share.png' || req.url === '/custom.png') { res.setHeader('Content-Type', 'image/png'); return res.end(photo); }
    if (req.url === '/iconsite/') { res.setHeader('Content-Type', 'text/html'); return res.end('<link rel="icon" href="/fav.png">'); }
    if (req.url === '/fav.png') { res.setHeader('Content-Type', 'image/png'); return res.end(PNG); }
    if (req.url === '/svgsite/') return res.end('<meta property="og:image" content="/x.svg">');
    if (req.url === '/big/') return res.end('<meta property="og:image" content="/huge.png">');
    if (req.url === '/huge.png') { res.setHeader('Content-Type', 'image/png'); return res.end(Buffer.concat([PNG, Buffer.alloc(3_100_000)])); }
    res.statusCode = 404; res.end();
  });
  await new Promise(r => site.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + site.address().port;
  const listings = {
    a: { id: 'a', image: '/placeholder.svg', image_mode: 'auto', contact: base + '/', details: {} },
    b: { id: 'b', image: '/placeholder.svg', image_mode: 'auto', contact: 'x', details: { website: base + '/iconsite/' } },
    c: { id: 'c', image: '/placeholder.svg', image_mode: 'none', contact: base + '/', details: {} },
    d: { id: 'd', image: '/placeholder.svg', image_mode: 'auto', contact: base + '/svgsite/', details: {} },
    e: { id: 'e', image: '/placeholder.svg', image_mode: 'auto', contact: base + '/big/', details: {} },
    f: { id: 'f', image: '/placeholder.svg', image_mode: 'auto', contact: 'https://www.openstreetmap.org/node/1', details: {} },
  };
  const dir = mkdtempSync(join(tmpdir(), 'media-'));
  const svc = createImageService({ getListing: async id => listings[id] || null, cacheDir: dir, allowPrivate: true });
  const call = id => new Promise(resolve => {
    const res = { headers: {}, writeHead(code, h) { this.code = code; Object.assign(this.headers, h); }, end(b) { this.body = b; resolve(this); } };
    svc.handle(res, id);
  });
  try {
    let r = await call('a');
    assert.equal(r.code, 200); assert.equal(r.headers['Content-Type'], 'image/png'); assert.equal(r.headers['X-Image-Kind'], 'photo');
    assert.match(r.headers['Content-Security-Policy'], /sandbox/);
    const before = hits; r = await call('a'); assert.equal(r.code, 200); assert.equal(hits, before, 'served from cache');
    r = await call('b'); assert.equal(r.code, 200); assert.equal(r.headers['X-Image-Kind'], 'icon');
    for (const id of ['c', 'd', 'e', 'f', 'missing']) { r = await call(id); assert.equal(r.code, 302, id); assert.equal(r.headers.Location, '/placeholder.svg'); }
    listings.a = { ...listings.a, image_mode: 'custom', image: base + '/custom.png' };
    const h = hits; r = await call('a'); assert.equal(r.code, 200); assert.ok(hits > h, 'staff change refetches');
    listings.a = { ...listings.a, image_mode: 'none' }; r = await call('a'); assert.equal(r.code, 302);
  } finally { await new Promise(r => site.close(r)); rmSync(dir, { recursive: true, force: true }); }
});
