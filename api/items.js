// Vercel function: /api/items  (new pieces added through the Review item step, the wishlist, and outfits)
// GET  -> { ok, items: [ {...item, u: "<photo url>"} ], wishlist: [ ... ], outfits: [ ... ] }   (public, like the rest of the closet; outfits hidden from visitors need the key)
// Wishlist pieces and outfits share the new_items table; their ids start with "x" and "o", closet pieces with "w".
// POST -> { item } without an image updates a wishlist piece, or an outfit's name, colors and tags (its picture and pieces stay); { remove: "x..." } deletes one (or an outfit, "o..."). Same header as below.
// POST -> { photo: { id: "w52", r, p, k }, image } gives a closet piece another photo, kept in its own row ("pw52") so the first photo stays; GET lists them as photos.
// POST -> { title: { id: "w52", ti } } gives a closet piece another name, kept in its own row ("tw52"); an empty one brings its first name back. GET lists them as titles.
// POST -> { item: {...}, image: "data:image/webp;base64,..." } with header "Authorization: Bearer <CLOSET_EDIT_KEY>"
// POST -> { original: { id: "w52" or "x...", og }, image } keeps the photo as it was taken; without an image it returns { ok, image } (null when there is none).
//         Originals are private (see _originals.js). The piece, wishlist piece or changed photo they belong to has the same og.
// GET ?stylist=1 -> { ok, stylist: { recs, rules, gone, mix, cold, warm, cfg, trial } }  the stylist's outfit recs, ratings and style rules (see _stylist.js). With the key it includes private comments.
// POST -> { stylist: { recs: { "r...": rec or null }, set: { rules, gone, mix, cold, warm, cfg } } } saves the parts that changed.
// Needs SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, CLOSET_EDIT_KEY and supabase/new_items.sql run once.
const crypto = require('node:crypto');
const originalsAt = require('./_originals');
const stylistAt = require('./_stylist');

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
const isOg = v => /^[a-z0-9]{6,20}$/.test(String(v || ''));
const withOg = raw => isOg(raw.og) ? { og: raw.og } : {}; // which stored original this photo was made from
const str = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

// Keep only the fields the site understands, with sane lengths.
function clean(raw, id, photoUrl) {
  const it = { id, a: str(raw.a, 40) || new Date().toISOString(), n: str(raw.n, 60) || 'Uncategorized', g: CATS.includes(raw.g) ? raw.g : 'other', s: str(raw.s, 60) };
  for (const k of LISTS) it[k] = (Array.isArray(raw[k]) ? raw[k] : []).map(x => str(x, 40)).filter(Boolean).slice(0, 40);
  it.b = str(raw.b, 60); it.z = str(raw.z, 4); it.ti = str(raw.ti, 80);
  if (raw.wa) it.wa = str(raw.wa, 40); // when it was added to the wishlist, for the activity log
  it.x = 0; it.r = Math.min(4, Math.max(0.25, Number(raw.r) || 0.75)); it.p = raw.p ? 1 : 0; it.v = 1; it.u = photoUrl;
  return { ...it, ...withOg(raw) };
}

const isWish = id => /^x[a-z0-9]{1,12}$/.test(id);
const webLink = v => { try { const u = new URL(String(v || '')); return /^https?:$/.test(u.protocol) ? u.href.slice(0, 2000) : ''; } catch { return ''; } };
function cleanWish(raw, id, photoUrl) {
  const n = parseFloat(raw.pr);
  return { id, a: str(raw.a, 40) || new Date().toISOString(), ti: str(raw.ti, 80) || 'Untitled item', b: str(raw.b, 60), link: webLink(raw.link), z: str(raw.z, 4), pr: Number.isFinite(n) && n >= 0 ? String(n) : '', r: Math.min(4, Math.max(0.25, Number(raw.r) || 0.75)), p: raw.p ? 1 : 0, u: photoUrl, ...withOg(raw) };
}

// An outfit: its name and tags, the picture of the canvas, and where each piece sits on it (see "outfits" in index.html)
const isOutfit = id => /^o[a-z0-9]{1,12}$/.test(id);
const LOOKS = ['c', 't', 'o', 'm', 'sn'];
const num = (v, lo, hi, d) => Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d;
function cleanOutfit(raw, id, photoUrl) {
  const it = { id, a: str(raw.a, 40) || new Date().toISOString(), ti: str(raw.ti, 80) || 'New outfit' };
  for (const k of LOOKS) it[k] = (Array.isArray(raw[k]) ? raw[k] : []).map(x => str(x, 40)).filter(Boolean).slice(0, 40);
  it.lay = (Array.isArray(raw.lay) ? raw.lay : []).filter(p => p && /^w\d{1,5}$/.test(p.i)).slice(0, 40)
    .map(p => ({ i: p.i, x: num(p.x, 0, 1, .5), y: num(p.y, 0, 1, .5), w: num(p.w, .02, 2, .4), ...(p.l ? { l: 1 } : {}) }));
  if (raw.hd) it.hd = 1; // hidden from visitors
  if (raw.cf) it.cf = 1; // the colors were picked by hand, so they no longer follow the pieces
  it.p = 1; it.u = photoUrl;
  return it;
}

// Saving an outfit without saying if it is hidden leaves that as it was
const keepHidden = (raw, old) => raw.hd === undefined && old && old.hd ? { ...raw, hd: 1 } : raw;

const isTitle = id => /^tw\d{1,5}$/.test(id);
const isPhoto = id => /^pw\d{1,5}$/.test(id);
const cleanPhoto = (raw, id, photoUrl) => ({ id: id.slice(1), r: num(raw.r, .25, 4, .75), p: raw.p ? 1 : 0, k: raw.k ? 1 : 0, u: photoUrl, ...withOg(raw) });

// A photo sent as a data URL
function readPhoto(image, maxMb = 3.5) {
  const m = /^data:image\/(webp|jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(String(image || ''));
  if (!m) return { status: 400, error: 'Send the photo as a data URL' };
  const bytes = Buffer.from(m[2], 'base64');
  if (bytes.length > maxMb * 1024 * 1024) return { status: 413, error: 'Photo is too big' };
  return { type: `image/${m[1]}`, ext: m[1] === 'jpeg' ? 'jpg' : m[1], bytes };
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const { SUPABASE_URL: base, SUPABASE_SERVICE_ROLE_KEY: service, CLOSET_EDIT_KEY: editKey } = process.env;
  if (!base || !service) return res.status(503).json({ ok: false, error: 'Not set up yet: add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel' });
  const root = base.replace(/\/$/, '');
  const rest = `${root}/rest/v1/new_items`;
  const headers = { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': 'application/json' };
  try {
    if (req.method === 'GET' && /[?&]stylist=1/.test(String(req.url))) return res.status(200).json({ ok: true, stylist: await stylistAt(root, service).get(!!editKey && keyMatches(req.headers.authorization, editKey)) });
    if (req.method === 'GET') {
      const r = await fetch(`${rest}?select=item_id,data&order=created_at.desc`, { headers });
      if (!r.ok) throw new Error(`Supabase ${r.status}: ${await r.text()}`);
      const rows = (await r.json()).filter(x => x.data);
      const mine = !!editKey && keyMatches(req.headers.authorization, editKey);
      const pick = is => rows.filter(x => is(x.item_id)).map(x => x.data);
      return res.status(200).json({ ok: true, items: pick(id => !isWish(id) && !isOutfit(id) && !isPhoto(id) && !isTitle(id)), wishlist: pick(isWish), outfits: pick(isOutfit).filter(o => mine || !o.hd), photos: pick(isPhoto), titles: pick(isTitle) });
    }
    if (req.method === 'POST') {
      if (!editKey) return res.status(503).json({ ok: false, error: 'Not set up yet: add CLOSET_EDIT_KEY in Vercel' });
      if (!keyMatches(req.headers.authorization, editKey)) return res.status(401).json({ ok: false, error: 'Wrong edit key' });
      let body;
      try { body = await readBody(req); } catch { return res.status(400).json({ ok: false, error: 'Bad JSON' }); }
      if (body.stylist && typeof body.stylist === 'object') { await stylistAt(root, service).save(body.stylist); return res.status(200).json({ ok: true }); }
      const originals = originalsAt(root, service);
      const photos = `${root}/storage/v1/object/public/${BUCKET}/`;
      const stored = async wid => {
        const r = await fetch(`${rest}?select=data&item_id=eq.${wid}`, { headers });
        if (!r.ok) throw new Error(`Supabase ${r.status}: ${(await r.text()).slice(0, 160)}`);
        return ((await r.json())[0] || {}).data;
      };
      if (body.remove !== undefined) {
        const gone = String(body.remove);
        if (!isWish(gone) && !isOutfit(gone)) return res.status(400).json({ ok: false, error: 'Bad item id' });
        const old = await stored(gone);
        const r = await fetch(`${rest}?item_id=eq.${gone}`, { method: 'DELETE', headers });
        if (!r.ok) throw new Error(`Removing it said ${r.status}: ${(await r.text()).slice(0, 160)}`);
        if (old && String(old.u).startsWith(photos + gone + '-')) await fetch(`${root}/storage/v1/object/${BUCKET}/${old.u.slice(photos.length)}`, { method: 'DELETE', headers }).catch(() => {});
        if (isWish(gone)) await originals.removeAll(gone).catch(e => console.error(e));
        return res.status(200).json({ ok: true });
      }
      if (body.original) {
        const { id: of, og } = body.original;
        if (!(isWish(String(of)) || /^w\d{1,5}$/.test(String(of))) || !isOg(og)) return res.status(400).json({ ok: false, error: 'Bad item id' });
        if (!body.image) return res.status(200).json({ ok: true, image: await originals.read(`${of}/${og}`) });
        const p = readPhoto(body.image, 3.2); // small enough to fit in an answer too, where it is a third bigger
        if (p.error) return res.status(p.status).json({ ok: false, error: p.error });
        await originals.save(`${of}/${og}`, p.type, p.bytes);
        return res.status(200).json({ ok: true });
      }
      if (body.title) {
        const id = 't' + String(body.title.id || ''), ti = str(body.title.ti, 80);
        if (!isTitle(id)) return res.status(400).json({ ok: false, error: 'Bad item id' });
        const r = ti
          ? await fetch(`${rest}?on_conflict=item_id`, { method: 'POST', headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ item_id: id, data: { id: id.slice(1), ti } }) })
          : await fetch(`${rest}?item_id=eq.${id}`, { method: 'DELETE', headers });
        if (!r.ok) throw new Error(`Saving the name said ${r.status}: ${(await r.text()).slice(0, 160)}`);
        return res.status(200).json({ ok: true });
      }
      const photo = !!body.photo, raw = body.photo || body.item || {};
      const id = (photo ? 'p' : '') + String(raw.id || '');
      if (photo && !isPhoto(id)) return res.status(400).json({ ok: false, error: 'Bad item id' });
      const wish = isWish(id), outfit = isOutfit(id);
      if ((wish || outfit) && !body.image) {
        const old = await stored(id);
        if (!old) return res.status(404).json({ ok: false, error: wish ? 'That item is no longer on the wishlist' : 'That outfit was deleted' });
        const item = outfit ? { ...cleanOutfit(keepHidden(raw, old), id, old.u), a: old.a, lay: old.lay } : { ...cleanWish({ ...raw, og: old.og }, id, old.u), a: old.a, r: old.r, p: old.p };
        const r = await fetch(`${rest}?item_id=eq.${id}`, { method: 'PATCH', headers: { ...headers, Prefer: 'return=minimal' }, body: JSON.stringify({ data: item }) });
        if (!r.ok) throw new Error(`Saving said ${r.status}: ${(await r.text()).slice(0, 160)}`);
        return res.status(200).json({ ok: true, item });
      }
      if (!photo && !wish && !outfit && !/^w\d{1,5}$/.test(id)) return res.status(400).json({ ok: false, error: 'Bad item id' });
      if (outfit && !(Array.isArray(raw.lay) && raw.lay.length)) return res.status(400).json({ ok: false, error: 'Add at least one item first' });
      const before = outfit || photo ? await stored(id) : null; // saving an outfit or a changed photo again replaces its picture
      const p = readPhoto(body.image);
      if (p.error) return res.status(p.status).json({ ok: false, error: p.error });
      const path = `${id}-${Date.now().toString(36)}.${p.ext}`;
      // Every photo gets its own file name, so browsers can keep it for a year. Without this header Supabase says no-cache.
      const up = await fetch(`${root}/storage/v1/object/${BUCKET}/${path}`, { method: 'POST', headers: { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': p.type, 'Cache-Control': 'max-age=31536000', 'x-upsert': 'true' }, body: p.bytes });
      if (!up.ok) throw new Error(`Photo storage said ${up.status}: ${(await up.text()).slice(0, 160)}`);
      const item = (photo ? cleanPhoto : wish ? cleanWish : outfit ? cleanOutfit : clean)(outfit ? keepHidden(raw, before) : raw, id, photos + path);
      if (before && before.a) item.a = before.a;
      const r = await fetch(`${rest}?on_conflict=item_id`, { method: 'POST', headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ item_id: id, data: item }) });
      if (!r.ok) throw new Error(`Saving the ${outfit ? 'outfit' : photo ? 'photo' : 'piece'} said ${r.status}: ${(await r.text()).slice(0, 160)}`);
      if (before && String(before.u).startsWith(photos + id + '-')) await fetch(`${root}/storage/v1/object/${BUCKET}/${before.u.slice(photos.length)}`, { method: 'DELETE', headers }).catch(() => {});
      if (photo && before && before.og && item.og && before.og !== item.og) await originals.remove(`${item.id}/${before.og}`).catch(e => console.error(e)); // replaced by another photo
      return res.status(200).json(photo ? { ok: true, photo: item } : { ok: true, item });
    }
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ ok: false, error: 'Use GET or POST' });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ ok: false, error: String(e && e.message || 'Server error').slice(0, 200) });
  }
};
