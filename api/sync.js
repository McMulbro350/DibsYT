/* Dibs sync: one small function that stores your list under a secret code.
   Needs a Redis database connected to the Vercel project (see README, step 1).
   No packages required. */
const crypto = require('crypto');

const ID_RE = /^[\w-]{11}$/;
const COLORS = ['red', 'blue', 'yellow'];
const num = (v) => (Number.isFinite(+v) ? +v : 0);
const str = (v, n) => String(v == null ? '' : v).slice(0, n);

function cleanItem(r) {
  if (!r || typeof r.id !== 'string' || !ID_RE.test(r.id)) return null;
  const o = { id: r.id, u: num(r.u) };
  if ('title' in r) o.title = str(r.title, 200);
  if ('channel' in r) o.channel = str(r.channel, 100);
  if ('added' in r) o.added = num(r.added);
  if ('watched' in r) o.watched = !!r.watched;
  if ('downloaded' in r) o.downloaded = !!r.downloaded;
  if ('t' in r) o.t = Math.max(0, Math.round(num(r.t)));
  if ('dur' in r) o.dur = Math.max(0, Math.round(num(r.dur)));
  return o;
}
function cleanList(l) {
  if (!l || typeof l.id !== 'string' || !l.id || l.id.length > 40) return null;
  return {
    id: l.id, name: str(l.name, 40), color: COLORS.includes(l.color) ? l.color : 'red',
    ids: (Array.isArray(l.ids) ? l.ids : []).filter((x) => typeof x === 'string' && ID_RE.test(x)).slice(0, 3000),
    u: num(l.u),
  };
}
function cleanTombs(t) {
  const o = {};
  if (t && typeof t === 'object') {
    for (const [k, v] of Object.entries(t).slice(0, 8000)) if (k.length <= 40) o[k] = num(v);
  }
  return o;
}
function clean(d) {
  d = d && typeof d === 'object' ? d : {};
  return {
    items: (Array.isArray(d.items) ? d.items : []).slice(0, 8000).map(cleanItem).filter(Boolean),
    lists: (Array.isArray(d.lists) ? d.lists : []).slice(0, 300).map(cleanList).filter(Boolean),
    tombs: cleanTombs(d.tombs),
    ltombs: cleanTombs(d.ltombs),
  };
}

// Newest edit wins, field by field, so a partial update (like a new resume time
// from the browser extension) never wipes the other fields.
function mergeRecords(a, b, tombsA, tombsB) {
  const map = new Map();
  for (const src of [a, b]) {
    for (const r of src) {
      const o = map.get(r.id);
      if (!o) { map.set(r.id, { ...r }); continue; }
      const [newer, older] = (r.u || 0) >= (o.u || 0) ? [r, o] : [o, r];
      map.set(r.id, { ...older, ...newer });
    }
  }
  const tombs = { ...tombsA };
  for (const [k, v] of Object.entries(tombsB)) tombs[k] = Math.max(tombs[k] || 0, v);
  for (const [id, tu] of Object.entries(tombs)) {
    const r = map.get(id);
    if (r && (r.u || 0) > tu) delete tombs[id];
    else map.delete(id);
  }
  return { records: [...map.values()], tombs };
}
function merge(a, b) {
  const i = mergeRecords(a.items, b.items, a.tombs, b.tombs);
  const l = mergeRecords(a.lists, b.lists, a.ltombs, b.ltombs);
  const alive = new Set(i.records.map((r) => r.id));
  l.records.forEach((x) => { x.ids = x.ids.filter((id) => alive.has(id)); });
  return { items: i.records, lists: l.records, tombs: i.tombs, ltombs: l.tombs };
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'content-type, x-dibs-key');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'method' });

  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return res.status(501).json({ error: 'not_configured' });

  const code = String(req.headers['x-dibs-key'] || '');
  if (!/^[A-Za-z0-9]{16,64}$/.test(code)) return res.status(400).json({ error: 'bad_code' });
  const key = 'dibs:' + crypto.createHash('sha256').update(code).digest('hex');

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};

  const redis = async (cmd) => {
    const r = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(cmd),
    });
    const j = await r.json();
    if (!r.ok || j.error) throw new Error(j.error || `redis ${r.status}`);
    return j.result;
  };

  try {
    const raw = await redis(['GET', key]);
    let stored = clean(raw ? JSON.parse(raw) : {});
    if (body.op === 'merge') {
      const merged = merge(stored, clean(body.data));
      const text = JSON.stringify(merged);
      if (text.length > 900000) return res.status(413).json({ error: 'too_big' });
      if (text !== raw) await redis(['SET', key, text]);
      stored = merged;
    } else if (body.op !== 'get') {
      return res.status(400).json({ error: 'bad_op' });
    }
    return res.status(200).json({ data: stored, now: Date.now() });
  } catch (e) {
    return res.status(502).json({ error: 'store_failed' });
  }
};
