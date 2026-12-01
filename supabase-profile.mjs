// Which Postgres schema BNMC's data lives in, inside the shared Supabase project.
// 0.7.0+ prefers "bnmc" (migration 016) and falls back to "public" until 016 is applied and
// "bnmc" is exposed in Supabase API settings. SUPABASE_SCHEMA=bnmc|public pins the choice.
// PostgREST selects the schema with Accept-Profile (reads) and Content-Profile (writes, RPC).
export function createProfile(env, fetchImpl = fetch, now = Date.now) {
  const url = env.SUPABASE_URL?.replace(/\/$/, ''), key = env.SUPABASE_PUBLISHABLE_KEY;
  const pinned = ['bnmc', 'public'].includes(env.SUPABASE_SCHEMA) ? env.SUPABASE_SCHEMA : null;
  let schema = pinned, checkedAt = 0, pending = null;
  async function probe() {
    try {
      const res = await fetchImpl(url + '/rest/v1/listings?select=id&limit=0', { headers: { apikey: key, 'Accept-Profile': 'bnmc' }, signal: AbortSignal.timeout(8000) });
      return res.ok ? 'bnmc' : 'public';
    } catch { return schema || 'public'; }
  }
  async function current() {
    if (pinned || !url || !key) return pinned || 'public';
    // Re-check often while on public (waiting for 016), rarely once on bnmc (in case of a rollback).
    const ttl = schema === 'bnmc' ? 600000 : 60000;
    if (schema && now() - checkedAt < ttl) return schema;
    pending ||= probe().then(s => { schema = s; checkedAt = now(); pending = null; return s; });
    return pending;
  }
  // Headers for a Supabase REST call; auth and storage endpoints need none.
  async function headers(path, method = 'GET') {
    if (!String(path).startsWith('/rest/v1/')) return {};
    const s = await current();
    if (s === 'public') return {};
    return ['GET', 'HEAD'].includes(method) ? { 'Accept-Profile': s } : { 'Content-Profile': s, 'Accept-Profile': s };
  }
  // Force a fresh check, e.g. after an error that suggests the schema changed.
  const reset = () => { if (!pinned) checkedAt = 0; };
  return { current, headers, reset };
}
