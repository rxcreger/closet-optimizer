// The stylist's outfit recs, their ratings and the style rules. Not a Vercel function (the name starts with "_"); /api/items hands them out and saves them.
// They are one JSON file in a private bucket, so no SQL is needed. Preview deployments use their own file, so trying things there never changes the live site's recs or rules.
// Shape: { recs: [ ... ], rules: [ ... ] or null (the starting rules in index.html), gone: [ids of dismissed suggestions], off: [ids of items left out of the recs], need: { today, free, combo: [occasions] }, mix: [today's outfit, unstyled item, new combo], cold, warm, sug: { k, l: [rules] } rules the AI found in the comments and which comments it read, facts: { item: [photo it was read from, what the AI saw in it, its color tone [a, b]] } for items that aren't in /facts.json, cfg: { name: number } the settings that were changed (their names and limits are SETS in index.html) }
const BUCKET = 'closet-stylist';
const LIVE = process.env.VERCEL_ENV === 'production';
const FILE = LIVE ? 'stylist.json' : 'stylist-preview.json';

const str = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const num = (v, lo, hi, d) => typeof v !== 'object' && v !== '' && Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d;
const list = (v, n, len) => (Array.isArray(v) ? v : []).map(x => str(x, len)).filter(Boolean).slice(0, n);
const isItem = id => /^w\d{1,5}$/.test(String(id));
const isRec = id => /^r[a-z0-9]{4,20}$/.test(String(id));
const isRule = id => /^[a-z][a-z0-9-]{0,60}$/.test(String(id));

function cleanRec(raw) {
  if (!raw || !isRec(raw.id) || !/^\d{4}-\d\d-\d\d$/.test(String(raw.d))) return null;
  const lay = (Array.isArray(raw.lay) ? raw.lay : []).filter(p => p && isItem(p.i)).slice(0, 12).map(p => ({ i: p.i, x: num(p.x, 0, 1, .5), y: num(p.y, 0, 1, .5), w: num(p.w, .02, 2, .4) }));
  if (!lay.length) return null;
  const r = { id: raw.id, d: raw.d, a: str(raw.a, 40), k: ['today', 'free', 'combo'].includes(raw.k) ? raw.k : 'combo', ti: str(raw.ti, 80) || 'Outfit rec', sn: list(raw.sn, 3, 20), o: list(raw.o, 3, 30), why: list(raw.why, 3, 160), lay };
  if (isItem(raw.f)) r.f = raw.f; // the unstyled item it was built around
  if (raw.lv) r.lv = 1; // laid out without overlaps
  if (raw.na) r.na = str(raw.na, 160); // why the AI gave no ideas for it
  if (Number.isFinite(raw.ck)) r.ck = Math.round(num(raw.ck, 0, 100, 0)); // how likely the AI thought it would be worn, from the finished picture
  if (raw.wx) r.wx = { t: num(raw.wx.t, -80, 140, 60), ic: str(raw.wx.ic, 12) };
  if (raw.ru && isRule(raw.ru.id)) r.ru = { id: raw.ru.id, say: str(raw.ru.say, 200) };
  if (['love', 'like', 'no'].includes(raw.rt)) {
    Object.assign(r, { rt: raw.rt, at: str(raw.at, 40), rs: list(raw.rs, 12, 40), cm: String(raw.cm ?? '').trim().slice(0, 500) });
    if (raw.pv) r.pv = 1; // the comment is private
    if (raw.hd) r.hd = 1; // hidden from visitors
    if (raw.sw) r.sw = str(raw.sw, 120);
    if (Array.isArray(raw.sx)) r.sx = raw.sx.filter(p => Array.isArray(p) && p.every(isItem)).slice(0, 12).map(p => p.slice(0, 2)); // swaps: [taken out, put in]
    if (/^o[a-z0-9]{1,12}$/.test(String(raw.of))) r.of = raw.of; // the outfit it was saved as
    if (/^o[a-z0-9]{1,12}$/.test(String(raw.ox))) r.ox = raw.ox; // an outfit made from it that was edited, then kept when the rec was taken out of the outfits
  }
  return r;
}
function cleanRule(raw) {
  if (!raw || !isRule(raw.id) || !['in', 'out', 'pre', 'opt'].includes(raw.verb)) return null;
  const r = { id: raw.id, say: str(raw.say, 200), cond: str(raw.cond, 200), verb: raw.verb, what: str(raw.what, 200), on: !!raw.on };
  if (!r.say || !r.cond || !r.what) return null;
  const a = raw.also; if (a && ['in', 'out', 'pre', 'opt'].includes(a.verb) && str(a.cond, 200) && str(a.what, 200)) r.also = { cond: str(a.cond, 200), verb: a.verb, what: str(a.what, 200) }; // a second if/then
  if (raw.sel && typeof raw.sel === 'object') { const s = {}; for (const k of ['cond', 'what']) if (Array.isArray(raw.sel[k])) s[k] = raw.sel[k].filter(isItem).slice(0, 400); if (Object.keys(s).length) r.sel = s; } // items picked by hand
  return r;
}
const blank = () => ({ facts: {}, recs: [], rules: null, gone: [], mix: [1, 3, 1], cold: 60, warm: 75, cfg: {}, sug: null, off: null, need: null });
const cleanCfg = raw => Object.fromEntries(Object.entries(raw).filter(([k, v]) => /^[a-z][A-Za-z]{0,11}$/.test(k) && typeof v === 'number' && Number.isFinite(v)).slice(0, 100).map(([k, v]) => [k, Math.min(100, Math.max(0, v))]));

// What visitors may see: no private comments, and no outfits hidden from them
function forVisitors(s) {
  return { ...s, facts: {}, gone: [], cfg: {}, sug: null, need: null, rules: s.rules && s.rules.filter(r => r.on), recs: s.recs.filter(r => !r.hd).map(r => r.pv ? { ...r, cm: '', pv: undefined } : r) };
}

module.exports = (root, service) => {
  const auth = { apikey: service, Authorization: `Bearer ${service}` }, object = `${root}/storage/v1/object`;
  const fail = async (what, r) => { throw new Error(`${what} said ${r.status}: ${(await r.text()).slice(0, 160)}`); };
  async function read() {
    const r = await fetch(`${object}/authenticated/${BUCKET}/${FILE}?t=${Date.now()}`, { headers: auth, cache: 'no-store' });
    if (!r.ok) { if (/not.?found/i.test(await r.clone().text())) return blank(); await fail('The stylist file', r); }
    return { ...blank(), ...await r.json() };
  }
  async function write(s) {
    const put = () => fetch(`${object}/${BUCKET}/${FILE}`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json', 'Cache-Control': 'max-age=0', 'x-upsert': 'true' }, body: JSON.stringify(s) });
    let r = await put();
    if (r.status === 404 || r.status === 400) { // the first save ever: make the private bucket
      const made = await fetch(`${root}/storage/v1/bucket`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: BUCKET, name: BUCKET, public: false }) });
      if (!made.ok && !/already exists|duplicate/i.test(await made.clone().text())) await fail('Making the stylist folder', made);
      r = await put();
    }
    if (!r.ok) await fail('Saving the stylist file', r);
  }
  return {
    async get(isOwner) { const s = await read(); return { ...(isOwner ? s : forVisitors(s)), trial: !LIVE }; },
    // Only what changed is sent: { recs: { id: rec or null to remove }, set: { rules, gone, mix, cold, warm, cfg, sug } }
    async save(patch) {
      const s = await read(), recs = new Map(s.recs.map(r => [r.id, r])), set = patch.set && typeof patch.set === 'object' ? patch.set : {};
      for (const [id, raw] of Object.entries(patch.recs && typeof patch.recs === 'object' ? patch.recs : {}).slice(0, 200)) {
        if (raw === null) { recs.delete(id); continue; }
        const r = cleanRec(raw); if (r && r.id === id) recs.set(id, r);
      }
      s.recs = [...recs.values()].sort((a, b) => a.a < b.a ? 1 : -1).slice(0, 6000);
      if (Array.isArray(set.rules)) s.rules = set.rules.map(cleanRule).filter(Boolean).slice(0, 200);
      if (set.facts && typeof set.facts === 'object') for (const [id, v] of Object.entries(set.facts).slice(0, 500)) if (isItem(id) && Array.isArray(v)) s.facts = { ...s.facts, [id]: [str(v[0], 60), str(v[1], 260), ...(Array.isArray(v[2]) ? [v[2].slice(0, 2).map(n => num(n, -128, 127, 0))] : [])] }; // what the AI saw in an item's photo, added to what's there
      if (Array.isArray(set.gone)) s.gone = set.gone.filter(isRule).slice(-500);
      if (Array.isArray(set.off)) s.off = [...new Set(set.off.filter(isItem))].slice(0, 500); // items left out of the recs; null = the starting list in index.html
      if (set.need === null) s.need = null; else if (set.need && typeof set.need === 'object') s.need = Object.fromEntries(['today', 'free', 'combo'].filter(k => Array.isArray(set.need[k])).map(k => [k, [...new Set(set.need[k].map(x => str(x, 40)).filter(Boolean))].slice(0, 60)])); // the occasions each type of rec is for; what's missing uses NEED0 in index.html
      if (Array.isArray(set.mix) && set.mix.length === 3) s.mix = set.mix.map(n => Math.round(num(n, 0, 5, 0)));
      s.cold = num(set.cold, 20, 100, s.cold); s.warm = num(set.warm, 20, 110, s.warm);
      if (set.cfg && typeof set.cfg === 'object' && !Array.isArray(set.cfg)) s.cfg = cleanCfg(set.cfg);
      if (set.sug && typeof set.sug === 'object') s.sug = { k: str(set.sug.k, 20), l: (Array.isArray(set.sug.l) ? set.sug.l : []).map(x => { const c = cleanRule(x); return c && { ...c, basis: str(x.basis, 240) }; }).filter(Boolean).slice(0, 10) }; // rules the AI found in the comments, waiting for review
      await write(s);
    },
  };
};
