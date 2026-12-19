// Vercel function: /api/removebg
// POST { image: "data:image/jpeg;base64,..." } with header "Authorization: Bearer <CLOSET_EDIT_KEY>"
//   -> { ok, image: "data:image/png;base64,..." }  the piece on a flat green background; the page cuts the green out.
// Needs GEMINI_API_KEY (Google AI Studio, billing on) and CLOSET_EDIT_KEY in Vercel.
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
const MODEL = process.env.GEMINI_IMAGE_MODEL || 'gemini-3.1-flash-image';
const PROMPT = 'Isolate the main clothing item, shoe, bag or accessory in this photo. Remove the person, mannequin, hanger, hands, hair, skin, other items and the whole background. Keep the item exactly as it is: same color, texture, shape, stitching and logos, with nothing added. Place it centered on a flat, pure chroma green (#00FF00) background with no shadow, no gradient and no floor. Leave a margin around it.';

// Same endpoint also handles { image, options } -> { ok, suggestion }: Gemini looks at the photo and picks
// subcategory, colors, tags, mood, occasion and fabric from the lists in options (kept in one file to stay under the 12-function limit).
const TEXT_MODEL = process.env.GEMINI_TEXT_MODEL || 'gemini-flash-latest';
const list = (a, n) => (Array.isArray(a) ? a : []).map(String).slice(0, n);

async function suggest(body, gkey, res) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(body.image || ''));
  if (!m) return res.status(400).json({ ok: false, error: 'Send the photo as a data URL' });
  const o = body.options || {};
  const subs = (Array.isArray(o.subcategories) ? o.subcategories : []).slice(0, 200).map(x => `${x.g} > ${x.s}`);
  const prompt = `You are a wardrobe cataloguer. Look at the single main piece in this photo and fill in its details. Choose ONLY from these lists, using the exact spelling.
subcategory (pick exactly one): ${JSON.stringify(subs)}
colors (1 to 3 main colors of the piece): ${JSON.stringify(list(o.colors, 60))}
tags (0 to 4 style tags; prefer these, new ones only if clearly needed, 1 to 2 words): ${JSON.stringify(list(o.tags, 120))}
mood (1 to 2): ${JSON.stringify(list(o.moods, 30))}
occasion (1 to 3): ${JSON.stringify(list(o.occasions, 40))}
fabric (0 to 2, only if you can tell): ${JSON.stringify(list(o.fabrics, 40))}
Reply with JSON only: {"subcategory":"<category > subcategory>","colors":[],"tags":[],"mood":[],"occasion":[],"fabric":[]}`;
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${TEXT_MODEL}:generateContent`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': gkey },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }, { inlineData: { mimeType: m[1], data: m[2] } }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.2 } }),
  });
  if (!r.ok) { console.error('Gemini', r.status, (await r.text()).slice(0, 300)); return res.status(502).json({ ok: false, error: 'The suggestion service said no' }); }
  const j = await r.json();
  const txt = ((j.candidates || [])[0]?.content?.parts || []).map(p => p.text || '').join('');
  let s; try { s = JSON.parse(txt.replace(/^```(?:json)?|```$/g, '').trim()); } catch { return res.status(502).json({ ok: false, error: 'Could not read the suggestion' }); }
  const [g, ...rest] = String(s.subcategory || '').split('>').map(x => x.trim());
  const keep = (a, allowed, n, free) => list(a, 12).filter(v => free || allowed.includes(v)).slice(0, n);
  const found = (Array.isArray(o.subcategories) ? o.subcategories : []).find(x => x.g === g && x.s === rest.join(' > '));
  return res.status(200).json({ ok: true, suggestion: {
    g: found ? found.g : '', s: found ? found.s : '',
    colors: keep(s.colors, list(o.colors, 60), 3), tags: keep(s.tags, [], 4, true).map(t => t.slice(0, 30)),
    mood: keep(s.mood, list(o.moods, 30), 2), occasion: keep(s.occasion, list(o.occasions, 40), 3), fabric: keep(s.fabric, list(o.fabrics, 40), 2),
  } });
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const { GEMINI_API_KEY: gkey, CLOSET_EDIT_KEY: editKey } = process.env;
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ ok: false, error: 'Use POST' }); }
  if (!gkey) return res.status(503).json({ ok: false, error: 'Not set up yet: add GEMINI_API_KEY in Vercel' });
  if (!editKey) return res.status(503).json({ ok: false, error: 'Not set up yet: add CLOSET_EDIT_KEY in Vercel' });
  if (!keyMatches(req.headers.authorization, editKey)) return res.status(401).json({ ok: false, error: 'Wrong edit key' });
  try {
    let body; try { body = await readBody(req); } catch { return res.status(400).json({ ok: false, error: 'Bad JSON' }); }
    if (body.options) return suggest(body, gkey, res);
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(body.image || ''));
    if (!m) return res.status(400).json({ ok: false, error: 'Send the photo as a data URL' });
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': gkey },
      body: JSON.stringify({ contents: [{ parts: [{ text: PROMPT }, { inlineData: { mimeType: m[1], data: m[2] } }] }], generationConfig: { responseModalities: ['IMAGE'] } }),
    });
    if (!r.ok) { console.error('Gemini', r.status, (await r.text()).slice(0, 300)); return res.status(502).json({ ok: false, error: 'The image service said no' }); }
    const j = await r.json();
    const part = ((j.candidates || [])[0]?.content?.parts || []).find(p => p.inlineData || p.inline_data);
    const d = part && (part.inlineData || part.inline_data);
    if (!d || !d.data) return res.status(502).json({ ok: false, error: 'No image came back' });
    return res.status(200).json({ ok: true, image: `data:${d.mimeType || d.mime_type || 'image/png'};base64,${d.data}` });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ ok: false, error: 'Server error' });
  }
};
