// Vercel function: /api/removebg
// POST { image: "data:image/jpeg;base64,..." } with header "Authorization: Bearer <CLOSET_EDIT_KEY>"
//   -> { ok, image: "data:image/png;base64,..." }  the piece on a flat green background; the page cuts the green out.
//   Clothes come back in the ghost mannequin look. Add name ("navy pants") to say which piece in the photo it is, and flat: true for shoes, bags and accessories.
//   Add key: "magenta" for a magenta (#FF00FF) background instead, for pieces that are green themselves.
//   Add redo: { cutout, reasons: ["cut", "gap"], note } to correct an earlier cutout: cutout is that cutout on the same flat
//   background, image is the photo it was made from (leave image out if only the cutout is left).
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
// One paid image does both: the cutout, and for clothes the ghost mannequin look (the same rules as Becca's ghost-mannequin-edit skill).
const GHOST = 'Show it as a ghost mannequin (invisible mannequin) product image: seen straight from the front, with its natural 3D worn shape, filled out as if worn by an invisible body and never flat. Where it opens, such as the neckline, waistband, cuffs, armholes and hems, show the inside back of the garment so it looks hollow. Complete any part of it that was hidden by hair, arms, a bag or another garment.';
const OWN = "keep its own shape, angle and position exactly as in the photo, and don't show it as if worn";
// Shiny parts would mirror the backdrop, and the page would cut those green spots out with it.
const NOSPILL = 'The green is only a backdrop and gives off no light: no green reflection, tint or glow on the item. Shiny metal, glass and glossy parts reflect only neutral white and gray, and stay solid and fully visible, however thin they are. Openings that go through the item, such as rings, chain links and handles, show the plain backdrop.';
const prompt = (name, flat) => `Isolate ${name ? `the ${name}` : 'the main clothing item, shoe, bag or accessory'} in this photo. Remove the person, mannequin, hanger, hands, hair, skin, every other garment or item and the whole background. ${flat ? `It is an accessory, so ${OWN}.` : `If it is a garment: ${GHOST} If it is a shoe, bag, belt, jewelry or other accessory, ${OWN}.`} Keep the item's exact color, texture, print, stitching, hardware, logos and proportions, with no new details. Place it whole and centered on a flat, pure chroma green (#00FF00) background with no shadow, no gradient and no floor. Leave a margin around it. ${NOSPILL}`;

// What the owner can pick in the Redo background removal sheet (PMWHY in index.html), as the image model is told it
const REASONS = {
  cut: 'Too much was cut off: parts of the item are missing. Bring back every missing part.',
  ghost: `It does not look like it is on a ghost mannequin. ${GHOST}`,
  gap: 'There is a hole or gap in the item that should not be there. Fill it in.',
  bg: 'Something that is not the item was left in, such as background, a hanger, a person or another item. Remove it.',
  edge: 'The edges of the item are rough. Make them clean and smooth.',
  color: 'The color of the item is off. Match its true color.',
};
function redoPrompt(redo, hasPhoto) {
  const note = String(redo.note || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const asks = [...(Array.isArray(redo.reasons) ? redo.reasons : []).filter(k => Object.hasOwn(REASONS, k)).map(k => REASONS[k]), ...(note ? [`In the owner's words: "${note}"`] : [])];
  if (!asks.length) return '';
  const reshape = Array.isArray(redo.reasons) && redo.reasons.includes('ghost');
  const cut = hasPhoto ? 'Image 2' : 'This image', ref = hasPhoto ? 'Image 1 is the original photo. ' : '';
  const how = hasPhoto ? 'using image 1 as the reference for what the item really looks like' : "continuing the item's own shape, material and pattern";
  return `${ref}${cut} is a cutout of the main item on a flat chroma green (#00FF00) background, and it has mistakes. Fix all of these, ${how}:\n${asks.map((a, n) => `${n + 1}. ${a}`).join('\n')}\nChange nothing else: keep the same item, ${reshape ? '' : 'angle, position, size, '}color, texture, stitching and logos as in ${cut.toLowerCase()}, with nothing added. Return only the corrected cutout, complete and uncropped, on the same flat, pure chroma green (#00FF00) background with no shadow, no gradient and no floor. ${NOSPILL}`;
}

// Same endpoint also handles { image, options } -> { ok, suggestion }: Gemini looks at the photo and picks
// subcategory, colors, tags, mood, occasion and fabric from the lists in options (kept in one file to stay under the 12-function limit).
const TEXT_MODEL = process.env.GEMINI_TEXT_MODEL || 'gemini-flash-latest';
const list = (a, n) => (Array.isArray(a) ? a : []).map(String).slice(0, n);

// { outfit: [{ title, colors, occasions, moods, tags }], options: { o, m, sn, t } } -> { ok, suggestion: { names, o, m, sn, t } }
// Text only: Gemini names an outfit made of those pieces and picks its occasion, mood, season and style tags from options.
async function suggestOutfit(body, gkey, res) {
  const o = body.options || {}, pieces = body.outfit.slice(0, 30).map(p => ({ title: String(p.title || '').slice(0, 80), colors: list(p.colors, 6), occasions: list(p.occasions, 8), moods: list(p.moods, 6), tags: list(p.tags, 10) }));
  if (!pieces.length) return res.status(400).json({ ok: false, error: 'Send at least one piece' });
  const prompt = `You are a personal stylist. A person put these pieces from their closet together as one outfit:
${JSON.stringify(pieces)}
Suggest 5 different names for the outfit. Each is 2 to 4 words in sentence case, specific to these pieces or where the outfit would be worn, easy to recognize in a list later (like "Camel coat workday", "Toile corset brunch" or "Gold and leather night out"), reading as a natural phrase rather than a list of garments, with no puns, emoji or quotation marks and without the word "outfit" or "ensemble". Most should pair the standout piece with where or when the outfit would be worn, and the first name is the best one.
Then tag the outfit as a whole, not piece by piece. Choose ONLY from these lists, using the exact spelling.
o, occasion (1 to 3): ${JSON.stringify(list(o.o, 40))}
m, mood (1 to 2): ${JSON.stringify(list(o.m, 30))}
sn, season it can be worn in (1 to 4): ${JSON.stringify(list(o.sn, 4))}
t, style (0 to 2): ${JSON.stringify(list(o.t, 60))}
Reply with JSON only: {"names":[],"o":[],"m":[],"sn":[],"t":[]}`;
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${TEXT_MODEL}:generateContent`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': gkey },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.8, thinkingConfig: { thinkingBudget: 0 } } }),
  });
  if (!r.ok) { console.error('Gemini', r.status, (await r.text()).slice(0, 300)); return res.status(502).json({ ok: false, error: 'The suggestion service said no' }); }
  const txt = (((await r.json()).candidates || [])[0]?.content?.parts || []).map(p => p.text || '').join('');
  let s; try { s = JSON.parse(txt.replace(/^```(?:json)?|```$/g, '').trim()); } catch { return res.status(502).json({ ok: false, error: 'Could not read the suggestion' }); }
  const keep = (k, n) => list(s[k], 12).filter(v => list(o[k], 60).includes(v)).slice(0, n);
  const names = [...new Set(list(s.names, 5).map(v => v.replace(/["“”]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60)).filter(Boolean))];
  return res.status(200).json({ ok: true, suggestion: { names, o: keep('o', 3), m: keep('m', 2), sn: keep('sn', 4), t: keep('t', 2) } });
}

// One text question to Gemini, answered in JSON; null when the answer can't be read
async function askJson(prompt, gkey, temperature) {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${TEXT_MODEL}:generateContent`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': gkey },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', temperature, thinkingConfig: { thinkingBudget: 0 } } }),
  });
  if (!r.ok) { console.error('Gemini', r.status, (await r.text()).slice(0, 300)); return null; }
  const txt = (((await r.json()).candidates || [])[0]?.content?.parts || []).map(p => p.text || '').join('');
  try { return JSON.parse(txt.replace(/^```(?:json)?|```$/g, '').trim()); } catch { return null; }
}
const line = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

// { stylist: { items: [[id, name, category, colors, tags, occasions, in an outfit 0/1]], outfits: [[ids]], loved, liked, disliked: [{ ids, why }], rules: ["If..., then..."], weather, season, slots: [{ k, f }], set: { ideas, temp, min, max, repeat, reuse, fresh } } }
//   With show: 1 it only returns { ok, prompt, model }, without asking the AI.
//   -> { ok, recs: [[{ ids, title, why }, ...], ...] }  a few ideas for each slot. The page checks every idea against the rules before showing it.
async function stylistRecs(q, gkey, res) {
  const set = q.set && typeof q.set === 'object' ? q.set : {};
  const ids = (v, n) => list(v, n).filter(x => /^w\d{1,5}$/.test(x));
  const items = (Array.isArray(q.items) ? q.items : []).slice(0, 500).filter(Array.isArray).map(i => [line(i[0], 8), line(i[1], 80), line(i[2], 50), list(i[3], 5).join('/'), list(i[4], 8).join('/'), list(i[5], 8).join('/'), i[6] ? 1 : 0].join(' | '));
  const slots = (Array.isArray(q.slots) ? q.slots : []).slice(0, 15).map((s, n) => `${n + 1}. ` + (s.k === 'today' ? `Today's outfit for this weather: ${line(q.weather, 80)}.` : s.k === 'free' ? `An outfit built around ${line(s.f, 8)}, which must be in it.${set.fresh ? ' Pair it with other items that are not in an outfit yet (0 in the last column) when they look good together.' : ''}` : 'A new combination of items that are already in outfits (1 in the last column) but not together yet.'));
  if (!items.length || !slots.length) return res.status(400).json({ ok: false, error: 'Send items and slots' });
  const looks = (v, n) => (Array.isArray(v) ? v : []).slice(0, n).map(x => ids(x, 12).join(' ')).filter(Boolean).join('\n') || 'none';
  const rated = v => (Array.isArray(v) ? v : []).slice(0, 40).map(x => ids(x && x.ids, 12).join(' ') + (x && x.why ? ` (${line(x.why, 240)})` : '')).filter(Boolean).join('\n') || 'none';
  // The owner's settings (the Settings page)
  const whole = (v, lo, hi, d) => Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
  const ideas = Math.round(whole(set.ideas, 1, 5, 3)), min = Math.round(whole(set.min, 2, 4, 3)), max = Math.round(whole(set.max, 4, 8, 6)), temp = whole(set.temp, 0, 2, 0.9);
  const prompt = `You are a personal stylist with great taste. You put outfits together only from one person's own closet, in that person's own style.

CLOSET (id | name | category | colors | tags | occasions | already in an outfit)
${items.join('\n')}

OUTFITS THEY HAVE, one per line. Learn their style from these: how they mix colors, shapes, fabrics and how dressed up they go.
${looks(q.outfits, 120)}

OUTFIT RECS THEY LOVED
${rated(q.loved)}

OUTFIT RECS THEY LIKED, but loved less
${rated(q.liked)}

OUTFIT RECS THEY DID NOT LIKE
${rated(q.disliked)}

THEIR STYLE RULES. Follow every one.
${list(q.rules, 100).map(r => '- ' + line(r, 420)).join('\n') || 'none'}

It is ${line(q.season, 10)} and the weather is ${line(q.weather, 80)}.

Make ${ideas} different idea${ideas === 1 ? '' : 's'} for each of these:
${slots.join('\n')}

Every idea is a complete outfit of ${min} to ${max} items: a top and a bottom, or a dress, jumpsuit or swimsuit, always with one pair of shoes, plus a jacket when the weather or season calls for it, and a bag or jewelry only when it helps. At most one item each of top, bottom, shoes and bag.${set.repeat ? '' : ' Never copy or nearly copy an outfit above.'}${set.reuse ? '' : ' Do not use an item in two different numbered outfits, except between ideas of the same number.'}
title: 2 to 6 words in sentence case, specific to the outfit, with no puns, no emoji and no names of brands.
why: one short plain sentence of at most 14 words about why these pieces work together, in the second person or with no person, for example "The brown leather warms up the cream pieces." Do not mention ids, rules or the weather.
Reply with JSON only: {"recs":[[{"ids":[],"title":"","why":""}]]} with one inner list per numbered outfit, in the same order.`;
  if (q.show) return res.status(200).json({ ok: true, prompt, model: TEXT_MODEL }); // only the words, for the settings page
  const s = await askJson(prompt, gkey, temp);
  if (!s || !Array.isArray(s.recs)) return res.status(502).json({ ok: false, error: 'The stylist could not answer' });
  return res.status(200).json({ ok: true, recs: slots.map((_, n) => (Array.isArray(s.recs[n]) ? s.recs[n] : []).slice(0, ideas).map(r => ({ ids: [...new Set(ids(r && r.ids, 10))], title: line(r && r.title, 60).replace(/["“”]/g, ''), why: line(r && r.why, 140) }))) });
}

// { rule: "in the owner's own words" } -> { ok, rule: { cond, verb, what } }, or { ok, ask: { q, options: [{ label, cond, verb, what }] } } when the words could mean several things
async function stylistRule(body, gkey, res) {
  const say = line(body.rule, 200);
  if (!say) return res.status(400).json({ ok: false, error: 'Write the rule first' });
  const s = await askJson(`Turn a person's style rule for their own closet into one if/then rule.
The rule, in their words: ${JSON.stringify(say)}

cond finishes the sentence "If ...". Use exactly one of these forms, or two joined by " and ":
- "it’s any outfit rec"
- "the season is winter" (or spring, summer, fall)
- "the weather is cold" (or warm, mild)
- "the occasion is festival" (or work, party, a night out, and so on)
- "an outfit has <items>", with the items in plain words by color, material and type, such as "an outfit has black shoes", "an outfit has a print" or "an outfit has long pants"
verb is one of: "in" (include), "out" (leave out), "pre" (prefer), "opt" (make optional).
what names items in plain words by color, material and type, such as "navy pants", "a jacket", "gold jewelry" or "sandals". Keep their meaning, add nothing.
Example: "Don’t wear black shoes with navy" -> {"cond":"an outfit has black shoes","verb":"out","what":"navy items"}
Example: "Always add a belt to dresses" -> {"cond":"an outfit has a dress","verb":"in","what":"a belt"}

Only when the words could mean clearly different things (such as "busy", "nice" or "cute"), ask instead: {"ask":"What does “busy” mean here?","options":[{"label":"Many prints","cond":"it’s any outfit rec","verb":"out","what":"a second print"},{"label":"Many colors","cond":"it’s any outfit rec","verb":"out","what":"a fourth color"},{"label":"Many accessories","cond":"it’s any outfit rec","verb":"out","what":"a third accessory"}]}
with 2 or 3 options and labels of at most 4 words.
Reply with JSON only: {"cond":"","verb":"","what":""} or the ask form.`, gkey, 0.1);
  const rule = r => r && ['in', 'out', 'pre', 'opt'].includes(r.verb) && line(r.cond, 200) && line(r.what, 200) ? { cond: line(r.cond, 200).replace(/^if\s+/i, '').replace(/[.,]+$/, ''), verb: r.verb, what: line(r.what, 200).replace(/\.+$/, '') } : null;
  const options = (s && Array.isArray(s.options) ? s.options : []).slice(0, 3).map(o => ({ label: line(o && o.label, 40), ...rule(o) })).filter(o => o.label && o.cond);
  if (s && s.ask && options.length > 1) return res.status(200).json({ ok: true, ask: { q: line(s.ask, 120), options } });
  const made = rule(s);
  return made ? res.status(200).json({ ok: true, rule: made }) : res.status(502).json({ ok: false, error: 'Could not read that rule' });
}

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
    if (Array.isArray(body.outfit)) return await suggestOutfit(body, gkey, res);
    if (body.stylist && typeof body.stylist === 'object') return await stylistRecs(body.stylist, gkey, res);
    if (body.rule !== undefined) return await stylistRule(body, gkey, res);
    if (body.options) return suggest(body, gkey, res);
    const redo = body.redo && typeof body.redo === 'object' ? body.redo : null;
    const photos = (redo ? [body.image, redo.cutout] : [body.image]).filter((v, n) => !(redo && n === 0 && !v)).map(v => /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(v || '')));
    if (photos.some(m => !m)) return res.status(400).json({ ok: false, error: 'Send the photo as a data URL' });
    const name = String(body.name || '').replace(/[^\p{L}\p{N} '&-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).toLowerCase(); // such as "navy pants", so other garments in the photo are left out
    const ask = redo ? redoPrompt(redo, photos.length > 1) : prompt(name, body.flat === true);
    if (!ask) return res.status(400).json({ ok: false, error: 'Say what should change' });
    const text = body.key === 'magenta' ? ask.replaceAll('chroma green (#00FF00)', 'chroma magenta (#FF00FF)').replace('The green is only', 'The magenta is only').replace('no green reflection', 'no magenta reflection') : ask;
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': gkey },
      body: JSON.stringify({ contents: [{ parts: [{ text }, ...photos.map(m => ({ inlineData: { mimeType: m[1], data: m[2] } }))] }], generationConfig: { responseModalities: ['IMAGE'] } }),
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
