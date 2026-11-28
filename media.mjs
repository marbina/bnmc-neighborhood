// Listing images fetched from each business's own website.
//
// GET /listing-image/<listing id> → the business's share image (og:image /
// twitter:image), else its app icon / favicon, fetched once, checked, cached
// on this server and served from our own origin. Staff can turn a listing's
// image off or point it at another URL (listings.image_mode).
//
// Safety: listing websites come from user submissions, so every request
// (including each redirect hop) must resolve to a public internet address —
// no localhost, private networks or cloud metadata endpoints. Images are
// limited in size, must actually be PNG/JPEG/GIF/WebP/ICO by their bytes (no
// SVG, which could carry script), and are served with a locked-down CSP.
import { lookup } from 'node:dns/promises';
import net from 'node:net';
import crypto from 'node:crypto';
import { mkdir, readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';

const PHOTO_TTL = 7 * 24 * 3600e3, MISS_TTL = 24 * 3600e3;
const MAX_HTML = 1_500_000, MAX_IMAGE = 3_000_000;

export function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0)
      || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v === '::' || v === '::1') return true;
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(v);
  }
  return true;
}

async function assertPublic(url, allowPrivate) {
  const u = new URL(url);
  if (!['http:', 'https:'].includes(u.protocol)) throw Error('unsupported protocol');
  if (u.username || u.password) throw Error('credentials in URL');
  if (u.port && !['80', '443'].includes(u.port) && !allowPrivate) throw Error('unusual port');
  if (allowPrivate) return u;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (/^localhost$/i.test(host) || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) throw Error('private host');
  const addrs = net.isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  if (!addrs.length || addrs.some(a => isPrivateAddress(a.address))) throw Error('private address');
  return u;
}

export async function safeFetch(url, { maxBytes, accept, allowPrivate = false, userAgent = 'BNMC-Nearby/1.0', fetchImpl = fetch, timeout = 8000 }) {
  let current = url;
  for (let hop = 0; hop < 5; hop++) {
    await assertPublic(current, allowPrivate);
    const res = await fetchImpl(current, { redirect: 'manual', headers: { 'User-Agent': userAgent, Accept: accept }, signal: AbortSignal.timeout(timeout) });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      current = new URL(res.headers.get('location'), current).href;
      continue;
    }
    if (!res.ok) throw Error('HTTP ' + res.status);
    const length = Number(res.headers.get('content-length') || 0);
    if (length > maxBytes) throw Error('too large');
    const chunks = [];
    let size = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) { reader.cancel().catch(() => {}); throw Error('too large'); }
      chunks.push(value);
    }
    return { url: current, headers: res.headers, buffer: Buffer.concat(chunks.map(c => Buffer.from(c))) };
  }
  throw Error('too many redirects');
}

export function sniffImage(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG') return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (buf[0] === 0 && buf[1] === 0 && buf[2] === 1 && buf[3] === 0) return 'image/x-icon';
  return null;
}

const attr = (tag, name) => {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return m ? (m[2] ?? m[3] ?? m[4] ?? '').trim() : '';
};
const decode = s => s.replace(/&amp;/g, '&').replace(/&#x2F;/gi, '/').replace(/&#47;/g, '/').replace(/&quot;/g, '"');

// Candidate images in order of preference: share image, then icons (largest first), then /favicon.ico.
export function findImageCandidates(html, baseUrl) {
  const head = html.slice(0, 400_000);
  const out = [], seen = new Set();
  const add = (url, kind) => {
    if (!url) return;
    try {
      const abs = new URL(decode(url), baseUrl).href;
      if (!/^https?:/.test(abs) || /\.svg(\?|#|$)/i.test(abs) || seen.has(abs)) return;
      seen.add(abs); out.push({ url: abs, kind });
    } catch { /* bad URL */ }
  };
  const metas = head.match(/<meta\b[^>]*>/gi) || [];
  for (const key of ['og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src']) {
    for (const m of metas) if ((attr(m, 'property') || attr(m, 'name')).toLowerCase() === key) add(attr(m, 'content'), 'photo');
  }
  const icons = (head.match(/<link\b[^>]*>/gi) || []).map(l => ({ rel: attr(l, 'rel').toLowerCase(), href: attr(l, 'href'), size: Math.max(0, ...(attr(l, 'sizes').match(/\d+/g) || ['0']).map(Number)) }))
    .filter(l => l.href && /(^|\s)(apple-touch-icon(-precomposed)?|icon|shortcut icon)(\s|$)/.test(l.rel))
    .sort((a, b) => (b.rel.includes('apple') - a.rel.includes('apple')) || b.size - a.size);
  for (const l of icons) add(l.href, 'icon');
  add('/favicon.ico', 'icon');
  return out;
}

const BNMC_SITE = 'https://bnmc.org/transportation/';
const websiteOf = l => {
  if (l.category === 'parking' && l.bnmc_managed) return BNMC_SITE;   // BNMC lots show BNMC's own image
  const d = l.details || {};
  const c = d.website || l.contact || '';
  return /^https?:\/\//i.test(c) && !/openstreetmap\.org/i.test(c) ? c : '';
};

export function createImageService({ getListing, cacheDir, allowPrivate = false, userAgent, fetchImpl = fetch, maxConcurrent = 4 }) {
  const inflight = new Map();
  let active = 0; const queue = [];
  const slot = () => new Promise(r => { if (active < maxConcurrent) { active++; r(); } else queue.push(r); });
  const release = () => { const next = queue.shift(); if (next) next(); else active--; };
  const opts = { allowPrivate, userAgent, fetchImpl };

  async function resolveImage(l) {
    const mode = l.image_mode || 'auto';
    if (mode === 'none') return null;
    if (mode === 'custom') {
      const r = await safeFetch(l.image, { ...opts, maxBytes: MAX_IMAGE, accept: 'image/*' });
      const type = sniffImage(r.buffer);
      return type ? { buffer: r.buffer, type, kind: 'photo' } : null;
    }
    const site = websiteOf(l);
    if (!site) return null;
    let candidates;
    try {
      const page = await safeFetch(site, { ...opts, maxBytes: MAX_HTML, accept: 'text/html,application/xhtml+xml' });
      candidates = findImageCandidates(page.buffer.toString('utf8'), page.url);
    } catch { candidates = [{ url: new URL('/favicon.ico', site).href, kind: 'icon' }]; }
    for (const c of candidates.slice(0, 5)) {
      try {
        const r = await safeFetch(c.url, { ...opts, maxBytes: MAX_IMAGE, accept: 'image/*' });
        const type = sniffImage(r.buffer);
        if (type && r.buffer.length > 60) return { buffer: r.buffer, type, kind: c.kind };
      } catch { /* try the next one */ }
    }
    return null;
  }

  const sourceKey = l => crypto.createHash('sha1').update(`${l.image_mode || 'auto'}|${l.image_mode === 'custom' ? l.image : websiteOf(l)}`).digest('hex').slice(0, 16);

  async function get(id) {
    const metaPath = join(cacheDir, id + '.json'), dataPath = join(cacheDir, id + '.img');
    const l = await getListing(id);
    if (!l) return null;
    const key = sourceKey(l);
    try {
      const meta = JSON.parse(await readFile(metaPath, 'utf8'));
      if (meta.key === key && Date.now() - meta.at < (meta.ok ? PHOTO_TTL : MISS_TTL)) {
        return meta.ok ? { ...meta, buffer: await readFile(dataPath) } : null;
      }
    } catch { /* not cached */ }
    await slot();
    let found = null;
    try { found = await resolveImage(l); } catch { found = null; } finally { release(); }
    await mkdir(cacheDir, { recursive: true });
    const meta = { key, at: Date.now(), ok: Boolean(found), type: found?.type, kind: found?.kind };
    if (found) { await writeFile(dataPath + '.tmp', found.buffer); await rename(dataPath + '.tmp', dataPath); }
    await writeFile(metaPath + '.tmp', JSON.stringify(meta)); await rename(metaPath + '.tmp', metaPath);
    return found ? { ...meta, buffer: found.buffer } : null;
  }

  return {
    async handle(res, id, head = false) {
      let img = null;
      try {
        if (!inflight.has(id)) inflight.set(id, get(id).finally(() => inflight.delete(id)));
        img = await inflight.get(id);
      } catch { img = null; }
      if (!img) { res.writeHead(302, { Location: '/placeholder.svg', 'Cache-Control': 'public, max-age=3600' }); return res.end(); }
      res.writeHead(200, { 'Content-Type': img.type, 'Content-Length': img.buffer.length, 'Cache-Control': 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", 'X-Image-Kind': img.kind });
      res.end(head ? undefined : img.buffer);
    },
    async invalidate(id) {
      for (const f of [id + '.json', id + '.img']) await unlink(join(cacheDir, f)).catch(() => {});
    },
  };
}
