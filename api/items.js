// Vercel function: /api/items  (new pieces added through the Review item step)
// GET  -> { ok, items: [ {...item, u: "<photo url>"} ] }   (public, like the rest of the closet)
// POST -> { item: {...}, image: "data:image/webp;base64,..." } with header "Authorization: Bearer <CLOSET_EDIT_KEY>"
// Needs SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, CLOSET_EDIT_KEY and supabase/new_items.sql run once.
const crypto = require('node:crypto');

function keyMatches(header, key) {
  const given = String(header || '').replace(/^Bearer\s+/i, '');
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(key).digest();
  return given.length > 0 && crypto.timingSafeEqual(a, b);
}
async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  let raw = '';
  for await (const chunk of req) raw += chunk;
  return JSON.parse(raw || '{}');
}
const BUCKET = 'closet-photos';
const LISTS = ['c', 't', 'f', 'o', 'm'];
const CATS = ['tops', 'bottoms', 'dresses', 'jumpsuits', 'outerwear', 'shoes', 'bags', 'accessories', 'swimwear', 'other'];
const str = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

// Keep only the fields the site understands, with sane lengths.
function clean(raw, id, photoUrl) {
  const it = { id, a: str(raw.a, 40) || new Date().toISOString(), n: str(raw.n, 60) || 'Uncategorized', g: CATS.includes(raw.g) ? raw.g : 'other', s: str(raw.s, 60) };
  for (const k of LISTS) it[k] = (Array.isArray(raw[k]) ? raw[k] : []).map(x => str(x, 40)).filter(Boolean).slice(0, 40);
  it.b = str(raw.b, 60); it.z = str(raw.z, 4); it.ti = str(raw.ti, 80);
  it.x = 0; it.r = Math.min(4, Math.max(0.25, Number(raw.r) || 0.75)); it.p = raw.p ? 1 : 0; it.v = 1; it.u = photoUrl;
  return it;
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const { SUPABASE_URL: base, SUPABASE_SERVICE_ROLE_KEY: service, CLOSET_EDIT_KEY: editKey } = process.env;
  if (!base || !service) return res.status(503).json({ ok: false, error: 'Not set up yet: add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel' });
  const root = base.replace(/\/$/, '');
  const rest = `${root}/rest/v1/new_items`;
  const headers = { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': 'application/json' };
  try {
    if (req.method === 'GET') {
      const r = await fetch(`${rest}?select=item_id,data&order=created_at.desc`, { headers });
      if (!r.ok) throw new Error(`Supabase ${r.status}: ${await r.text()}`);
      const rows = await r.json();
      return res.status(200).json({ ok: true, items: rows.map(x => x.data).filter(Boolean) });
    }
    if (req.method === 'POST') {
      if (!editKey) return res.status(503).json({ ok: false, error: 'Not set up yet: add CLOSET_EDIT_KEY in Vercel' });
      if (!keyMatches(req.headers.authorization, editKey)) return res.status(401).json({ ok: false, error: 'Wrong edit key' });
      let body;
      try { body = await readBody(req); } catch { return res.status(400).json({ ok: false, error: 'Bad JSON' }); }
      const raw = body.item || {};
      const id = String(raw.id || '');
      if (!/^w\d{1,5}$/.test(id)) return res.status(400).json({ ok: false, error: 'Bad item id' });
      const m = /^data:image\/(webp|jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(String(body.image || ''));
      if (!m) return res.status(400).json({ ok: false, error: 'Send the photo as a data URL' });
      const bytes = Buffer.from(m[2], 'base64');
      if (bytes.length > 3.5 * 1024 * 1024) return res.status(413).json({ ok: false, error: 'Photo is too big' });
      const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
      const path = `${id}-${Date.now().toString(36)}.${ext}`;
      const up = await fetch(`${root}/storage/v1/object/${BUCKET}/${path}`, { method: 'POST', headers: { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': `image/${m[1]}`, 'x-upsert': 'true' }, body: bytes });
      if (!up.ok) throw new Error(`Photo storage said ${up.status}: ${(await up.text()).slice(0, 160)}`);
      const item = clean(raw, id, `${root}/storage/v1/object/public/${BUCKET}/${path}`);
      const r = await fetch(`${rest}?on_conflict=item_id`, { method: 'POST', headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ item_id: id, data: item }) });
      if (!r.ok) throw new Error(`Saving the piece said ${r.status}: ${(await r.text()).slice(0, 160)}`);
      return res.status(200).json({ ok: true, item });
    }
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ ok: false, error: 'Use GET or POST' });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ ok: false, error: String(e && e.message || 'Server error').slice(0, 200) });
  }
};
