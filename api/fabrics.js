// Vercel function: /api/fabrics
// GET  -> { ok, fabrics: { "<item id>": ["Cotton", "Spandex"] } }   (public; fabrics aren't private)
// POST -> { id, fabrics: [...] } with header "Authorization: Bearer <CLOSET_EDIT_KEY>"; [] clears them
// Same env vars as /api/categories: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, CLOSET_EDIT_KEY.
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

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: service, CLOSET_EDIT_KEY: editKey } = process.env;
  if (!url || !service) return res.status(503).json({ ok: false, error: 'Not set up yet: add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel' });
  const rest = `${url.replace(/\/$/, '')}/rest/v1/item_fabrics`;
  const headers = { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': 'application/json' };

  try {
    if (req.method === 'GET') {
      const r = await fetch(`${rest}?select=item_id,fabrics`, { headers });
      if (!r.ok) throw new Error(`Supabase ${r.status}: ${await r.text()}`);
      const rows = await r.json();
      const fabrics = {};
      for (const row of rows) fabrics[row.item_id] = Array.isArray(row.fabrics) ? row.fabrics : [];
      return res.status(200).json({ ok: true, fabrics });
    }

    if (req.method === 'POST') {
      if (!editKey) return res.status(503).json({ ok: false, error: 'Not set up yet: add CLOSET_EDIT_KEY in Vercel' });
      if (!keyMatches(req.headers.authorization, editKey)) return res.status(401).json({ ok: false, error: 'Wrong edit key' });
      let body;
      try { body = await readBody(req); } catch { return res.status(400).json({ ok: false, error: 'Bad JSON' }); }
      const id = String(body.id || '');
      if (!/^w\d{1,4}$/.test(id)) return res.status(400).json({ ok: false, error: 'Unknown item' });
      if (!Array.isArray(body.fabrics)) return res.status(400).json({ ok: false, error: 'fabrics must be a list' });
      const list = [], seen = new Set();
      for (const x of body.fabrics) {
        const name = String(x ?? '').replace(/\s+/g, ' ').trim();
        if (!name) continue;
        if (name.length > 40) return res.status(400).json({ ok: false, error: 'A material is too long' });
        if (seen.has(name.toLowerCase())) continue;
        seen.add(name.toLowerCase()); list.push(name);
      }
      if (list.length > 40) return res.status(400).json({ ok: false, error: 'Too many materials' });
      const r = await fetch(`${rest}?on_conflict=item_id`, {
        method: 'POST',
        headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({ item_id: id, fabrics: list, updated_at: new Date().toISOString() }),
      });
      if (!r.ok) throw new Error(`Supabase ${r.status}: ${await r.text()}`);
      return res.status(200).json({ ok: true });
    }

    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ ok: false, error: 'Use GET or POST' });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ ok: false, error: 'Server error' });
  }
};
