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
async function askJson(prompt, gkey, temperature, more = [], note = {}) { // note.why: what went wrong
  // more: pictures and words after the question
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${TEXT_MODEL}:generateContent`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': gkey },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }, ...more] }], generationConfig: { responseMimeType: 'application/json', temperature, thinkingConfig: { thinkingBudget: 0 } } }),
  });
  if (!r.ok) { console.error('Gemini', r.status, (await r.text()).slice(0, 300)); note.why = `Gemini said ${r.status}`; return null; }
  const txt = (((await r.json()).candidates || [])[0]?.content?.parts || []).map(p => p.text || '').join('');
  try { return JSON.parse(txt.replace(/^```(?:json)?|```$/g, '').trim()); } catch { console.error('Gemini answer', txt.length, txt.slice(-200)); note.why = `The answer was not JSON, ${txt.length} characters`; return null; }
}
const line = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

// { stylist: { items: [[id, name, category, colors, tags, occasions, in an outfit 0/1, what the AI saw in its photo]], outfits: [[ids]], loved, liked, disliked: [{ ids, why }], rules: ["If..., then..."], weather, season, slots: [{ k, f, need: the occasions it is for, out: [ids that don't fit] }], set: { ideas, temp, min, max, repeat, newPair, passed: ["top|bottom"], tones, reuse, fresh } } }
//   With show: 1 it only returns { ok, prompt, model }, without asking the AI.
//   -> { ok, recs: [[{ ids, title, why }, ...], ...] }  a few ideas for each slot. The page checks every idea against the rules before showing it.
async function stylistRecs(q, gkey, res) {
  const set = q.set && typeof q.set === 'object' ? q.set : {};
  const ids = (v, n) => list(v, n).filter(x => /^w\d{1,5}$/.test(x));
  const items = (Array.isArray(q.items) ? q.items : []).slice(0, 500).filter(Array.isArray).map(i => [line(i[0], 8), line(i[1], 80), line(i[2], 50), list(i[3], 5).join('/'), list(i[4], 8).join('/'), list(i[5], 8).join('/'), i[6] ? 1 : 0, ...(i[7] ? [line(i[7], 260)] : [])].join(' | ')), photos = items.some((_, n) => q.items[n] && q.items[n][7]);
  const slots = (Array.isArray(q.slots) ? q.slots : []).slice(0, 15).map((s, n) => `${n + 1}. ` + (s.k === 'today' ? `Today's outfit for this weather: ${line(q.weather, 80)}.` : s.k === 'free' ? `An outfit built around ${line(s.f, 8)}, which must be in it.${['Winter', 'Spring', 'Summer', 'Fall'].includes(s.sn) ? ` Make it a ${s.sn.toLowerCase()} outfit for ${{ Winter: 'cold', Summer: 'warm' }[s.sn] || 'mild'} weather, not for today: every item should suit ${s.sn.toLowerCase()}.` : ''}${set.fresh ? ' Pair it with other items that are not in an outfit yet (0 for already in an outfit) when they look good together.' : ''}` : 'A new combination of items that are already in outfits (1 for already in an outfit) but not together yet.') + (s.need ? ` It is for these occasions: ${line(s.need, 300)}.` : '') + (ids(s.out, 500).length ? ` Never use these items in it: ${ids(s.out, 500).join(' ')}.` : ''));
  if (!items.length || !slots.length) return res.status(400).json({ ok: false, error: 'Send items and slots' });
  const looks = (v, n) => (Array.isArray(v) ? v : []).slice(0, n).map(x => ids(x, 12).join(' ')).filter(Boolean).join('\n') || 'none';
  const rated = v => (Array.isArray(v) ? v : []).slice(0, 40).map(x => ids(x && x.ids, 12).join(' ') + (x && x.why ? ` (${line(x.why, 240)})` : '')).filter(Boolean).join('\n') || 'none';
  // The owner's settings (the Settings page)
  const whole = (v, lo, hi, d) => Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
  const ideas = Math.round(whole(set.ideas, 1, 5, 3)), min = Math.round(whole(set.min, 2, 4, 3)), max = Math.round(whole(set.max, 4, 8, 6)), temp = whole(set.temp, 0, 2, 0.9);
  const pairs = list(set.passed, 400).filter(x => /^w\d{1,5}\|w\d{1,5}$/.test(x)).map(x => x.replace('|', ' with ')); // tops and bottoms from recs they passed on
  const prompt = `You are a personal stylist with great taste. You put outfits together only from one person's own closet, in that person's own style.

CLOSET (id | name | category | colors | tags | occasions | already in an outfit${photos ? ' | from its photo' : ''})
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

Every idea is a complete outfit of ${min} to ${max} items: a top and a bottom, or a dress, jumpsuit or swimsuit, always with one pair of shoes, plus a jacket when the weather or season calls for it, and a bag or jewelry only when it helps or a rule asks for it. At most one item each of top, bottom, shoes and bag.${set.repeat ? '' : ' Never copy or nearly copy an outfit above.'}${pairs.length ? ` Never use these tops and bottoms together, they said no to them: ${pairs.join(', ')}.` : ''}${set.newPair ? ' Never use a top with a bottom that are already together in one of the outfits they have, even with other shoes or a different jacket.' : ''}${set.tones ? ' Match the color tones of the top and bottom: two colors should be in the same or a nearby tone, or one of the two is a neutral. Never put two strong colors from different tones together, such as green with red.' : ''}${set.reuse ? '' : ' Do not use an item in two different numbered outfits, except between ideas of the same number.'}${photos ? `
${FACTS} Use this to choose items that really go together, and never call a clash a balance:
- How dressy: the ranges of the top, bottom, shoes and jacket should meet. One dressy item with casual ones works only when it is clearly on purpose, such as a corset with jeans.
- Setting: do not mix festival, club or evening items with plain daytime or office ones.
- Shape: loose with loose or skintight with skintight rarely works, and a long top hides a high waist.
- Boldness: give a bold item plainer company, but do not make a whole outfit of plain items.
- Warmth: do not mix summer items with deep winter ones.` : ''}
title: 2 to 6 words in sentence case, specific to the outfit, with no puns, no emoji and no names of brands.
why: one short plain sentence of at most 14 words about why these pieces work together, in the second person or with no person, for example "The brown leather warms up the cream pieces." Do not mention ids, rules or the weather.
Reply with JSON only: {"recs":[[{"ids":[],"title":"","why":""}]]} with one inner list per numbered outfit, in the same order.`;
  if (q.show) return res.status(200).json({ ok: true, prompt, model: TEXT_MODEL }); // only the words, for the settings page
  const note = {}, s = await askJson(prompt, gkey, temp, [], note);
  if (!s || !Array.isArray(s.recs)) return res.status(502).json({ ok: false, error: note.why || 'The answer had no recs' });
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

// { learn: { min, items: [[id, name, category, colors, tags, occasions]], rated: [{ ids, rt, rs, cm, sn }], rules, gone } }
//   -> { ok, rules: [{ say, cond, verb, what, condIds, whatIds, from: [comment numbers] }] }  rules the owner's own comments point to
async function stylistLearn(q, gkey, res) {
  const items = (Array.isArray(q.items) ? q.items : []).slice(0, 500).filter(Array.isArray).map(i => [line(i[0], 8), line(i[1], 80), line(i[2], 50), list(i[3], 5).join('/'), list(i[4], 8).join('/'), list(i[5], 8).join('/')]);
  const name = new Map(items.map(i => [i[0], i[1]])), ids = v => list(v, 200).filter(x => name.has(x)), min = Math.min(10, Math.max(2, Math.round(q.min) || 3));
  const rated = (Array.isArray(q.rated) ? q.rated : []).slice(0, 60).filter(r => r && line(r.cm, 500));
  if (!items.length || !rated.length) return res.status(400).json({ ok: false, error: 'Send items and comments' });
  const said = { love: 'loved', like: 'liked', no: 'passed on' };
  const ask = () => askJson(`A person rated outfits made from their own closet and wrote comments. Find the style rules their comments point to, so the next outfits are better.

CLOSET (id | name | category | colors | tags | occasions)
${items.map(i => i.join(' | ')).join('\n')}

COMMENTS (number. what they thought of the outfit: its items; reasons they picked; what they wrote)
${rated.map((r, n) => `${n + 1}. ${said[r.rt] || 'rated'}: ${ids(r.ids).map(id => `${id} ${name.get(id)}`).join(', ')}${list(r.rs, 12).length ? `; reasons: ${list(r.rs, 12).join(', ')}` : ''}; wrote: ${JSON.stringify(line(r.cm, 500))}`).join('\n')}

RULES THEY ALREADY HAVE
${list(q.rules, 100).map(r => '- ' + line(r, 420)).join('\n') || 'none'}

RULES THEY TURNED DOWN. Do not suggest these or anything close to them.
${list(q.gone, 100).map(r => '- ' + line(r, 80)).join('\n') || 'none'}

How to read the comments:
- Work out which items they say do not go together, and why: how dressy each one is, the occasion each one is for, length and fit, color, season, or how plain or bold. The other items in that outfit are not the problem.
- Never blame an item only because it was in several outfits they passed on. Never write a rule that leaves one item out of every outfit.
- First write one note for every comment: which items were the problem and the general reason, such as "too dressy for casual pants", "long top hides high waist", "plain with plain", "two statement pieces", "summer with winter" or "red with silver". An empty note when it says nothing about what goes together.
- Then group notes with the same general reason, also when the items and the words are different, and turn each group of at least ${min} comments into one rule about kinds of items. Look for every such group: too dressy and too casual next to each other is one reason, whichever item is the dressy one, and so are length and fit, plain and bold, color, and season. Leave out a comment that the rule would not have helped. A reason with fewer than ${min} comments is not a rule yet.
- A comment on an outfit they loved shows what works. Never write a rule against it.
- Skip what their rules already say, and comments about missing photos, wrong tags or repeats.

For each rule, at most 4:
say: the rule in plain words they would use, at most 12 words. It must say the same as cond, verb and what: "Don’t ..." only with out.
cond: finishes "If ...". Use "an outfit has <kind of items>", or "the season is winter", "the weather is cold" or "the occasion is work", or two joined by " and ".
verb: "out" (leave out) for things that clash, "pre" (prefer) for what to add or choose instead. Use "in" (include) only for a must.
what: the kind of items to leave out or prefer, in plain words.
condIds: ids of every item in the closet that cond's items mean (empty when cond names no items). whatIds: the same for what. Judge each item by its name, category, tags and occasions, and list only clear cases. For the comments in from, the items that were the problem must be in these lists.
from: the numbers of the comments that support it. With out, each of those outfits has an item from condIds and another from whatIds. With pre or in, it has one from condIds and none from whatIds.
Reply with JSON only: {"notes":["1: ..."],"rules":[{"say":"","cond":"","verb":"","what":"","condIds":[],"whatIds":[],"from":[]}]}`, gkey, 0.2);
  const find = s => {
    if (!s || !Array.isArray(s.rules)) return null;
    const rules = s.rules.slice(0, 4).filter(r => r && ['in', 'out', 'pre'].includes(r.verb) && line(r.say, 200) && line(r.cond, 200) && line(r.what, 200)).map(r => ({
      say: line(r.say, 200).replace(/\.+$/, '').replace(/'/g, '’'), cond: line(r.cond, 200).replace(/^if\s+/i, '').replace(/[.,]+$/, '').replace(/'/g, '’'), verb: r.verb, what: line(r.what, 200).replace(/\.+$/, '').replace(/'/g, '’'),
      condIds: ids(r.condIds), whatIds: ids(r.whatIds), from: [...new Set((Array.isArray(r.from) ? r.from : []).map(Number).filter(n => Number.isInteger(n) && n > 0 && n <= rated.length))] })).filter(r => r.from.length >= min);
    // Checked against the outfits themselves: all but one of the comments must be on an outfit the rule would have changed, and a loved outfit never counts
    const helps = (r, n) => {
      const l = ids(rated[n - 1].ids), a = r.condIds.length ? l.filter(id => r.condIds.includes(id)) : l, b = l.filter(id => r.whatIds.includes(id));
      if ((r.condIds.length && !a.length)) return false;
      return r.verb !== 'out' ? !b.length : r.condIds.length ? b.some(id => a.some(x => x !== id)) : b.length > 0;
    };
    return rules.map(r => ({ ...r, from: r.from.filter(n => rated[n - 1].rt !== 'love') })).filter(r => r.from.length >= min && r.from.filter(n => helps(r, n)).length >= r.from.length - 1 && r.whatIds.length > 1);
  };
  let rules = find(await ask()); if (!rules || !rules.length) rules = find(await ask()) || rules; // now and then it misses a pattern the first time
  if (!rules) return res.status(502).json({ ok: false, error: 'Could not read the comments' });
  return res.status(200).json({ ok: true, rules });
}

// What the photo facts mean, for the two questions that use them
const FACTS = '"From its photo" is what the item looks like. Dressy goes from 1 (gym or lounge) through 2 (casual), 3 (smart casual or office) and 4 (evening) to 5 (formal). Bold goes from 1 (plain) to 5 (statement piece), and warmth from 1 (summer only) to 5 (deep winter).';
const dataUrl = v => { const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(v || '')); return m && { inlineData: { mimeType: m[1], data: m[2] } }; };

// { facts: [{ id, name, image }] } up to 10 items -> { ok, facts: { id: "what the photo shows" } }
async function itemFacts(q, gkey, res) {
  const l = q.slice(0, 10).map(x => ({ id: line(x && x.id, 8), name: line(x && x.name, 80), pic: dataUrl(x && x.image) })).filter(x => /^w\d{1,5}$/.test(x.id) && x.pic);
  if (!l.length) return res.status(400).json({ ok: false, error: 'Send items with photos' });
  const s = await askJson(`Each photo shows one item from a person's closet. Judge only what the photo shows. Reply with JSON only, one entry per item in the same order:
{"items":[{"id":"", "dressy":[lowest, highest] (1 = gym or lounge, 2 = casual daytime, 3 = smart casual or office, 4 = evening or party, 5 = formal; the outfits it can honestly sit in, usually 1 or 2 steps wide),
"setting":"daytime"|"office"|"evening"|"club"|"festival"|"beach"|"any" (where it clearly belongs),
"fit":"skintight"|"fitted"|"regular"|"loose"|"oversized"|"na",
"length":"cropped"|"waist"|"hip"|"long"|"mini"|"midi"|"maxi"|"full"|"ankle"|"knee-high"|"na",
"rise":"high"|"mid"|"low"|"na",
"bold":1-5 (1 = plain basic, 5 = statement piece),
"warmth":1-5 (1 = summer only, 3 = any season, 5 = deep winter),
"look":"at most 14 words: color, material, shape, details"}]}`, gkey, 0, l.flatMap(x => [{ text: `${x.id}: ${x.name}` }, x.pic]));
  if (!s || !Array.isArray(s.items)) return res.status(502).json({ ok: false, error: 'The photos could not be read' });
  const n = v => Math.min(5, Math.max(1, Math.round(Number(v)) || 3)), word = v => /^[a-z-]{2,12}$/.test(String(v)) && v !== 'na' ? v : '', facts = {};
  for (const x of s.items) {
    if (!x || !l.some(i => i.id === x.id) || !line(x.look, 1)) continue;
    const d = (Array.isArray(x.dressy) ? x.dressy : [x.dressy]).map(n).sort();
    facts[x.id] = [line(x.look, 120).replace(/[;|.]+/g, ','), `dressy ${d[0]}-${d[d.length - 1]}`, word(x.setting) && x.setting !== 'any' && 'for ' + x.setting, word(x.fit) && x.fit + ' fit', word(x.length) && x.length + ' length', word(x.rise) && x.rise + ' rise', `bold ${n(x.bold)}`, `warmth ${n(x.warmth)}`].filter(Boolean).join('; ');
  }
  return res.status(200).json({ ok: true, facts });
}

// { look: { outfits: [{ items: ["name; what the photo shows"], image }], rated: ["LOVED: ... They said: ..."], weather, season } } -> { ok, scores: [0 to 100 or null] }
// The AI looks at the finished pictures and says how likely each outfit is to be worn. It only helps to pick: nothing is dropped for a low score.
async function lookAt(q, gkey, res) {
  const l = (Array.isArray(q.outfits) ? q.outfits : []).slice(0, 25).map(o => ({ items: list(o && o.items, 10).map(x => line(x, 420)), sn: ['Winter', 'Spring', 'Summer', 'Fall'].includes(o && o.season) ? o.season : '', pic: dataUrl(o && o.image) }));
  if (!l.length || l.some(o => !o.pic || !o.items.length)) return res.status(400).json({ ok: false, error: 'Send outfits with pictures' });
  const s = await askJson(`You check outfits for one person before they see them. They only want to see outfits they would really wear exactly as shown. Be strict but fair: one item that does not belong is enough for a low score, yet a mix that works on purpose scores high.

WHAT THEY THOUGHT OF OTHER OUTFITS. Learn what they notice and what they like:
${(Array.isArray(q.rated) ? q.rated : []).slice(0, 80).map(x => '- ' + line(x, 900)).join('\n') || 'none yet'}

${FACTS}
It is ${line(q.season, 10)} and the weather is ${line(q.weather, 80)}.

Below are ${l.length} outfits, each with its items and a picture. Judge each one by itself. Look at the top with the bottom, the shoes with the bottom, and the jacket with the rest. Check how dressy each item is and what occasion it is for, shape and length together, colors (also of the jewelry), plain or competing statement pieces, and season. Missing jewelry alone is not a problem.
Reply with JSON only: {"outfits":[{"n":1,"problem":"at most 12 words, or empty","score":0-100}]} with every outfit in the same order, where score is the chance in percent that they would wear it exactly as shown. Use the whole range, so that a better outfit always scores higher than a worse one.`, gkey, 0, l.flatMap((o, n) => [{ text: `OUTFIT ${n + 1}${o.sn ? ` (for ${o.sn.toLowerCase()}, not for today’s weather)` : ''}\n${o.items.map(x => '- ' + x).join('\n')}` }, o.pic]));
  if (!s || !Array.isArray(s.outfits)) return res.status(502).json({ ok: false, error: 'The pictures could not be checked' });
  return res.status(200).json({ ok: true, scores: l.map((_, n) => { const x = s.outfits.find(o => o && Number(o.n) === n + 1), v = x && x.score; return typeof v === 'number' && Number.isFinite(v) ? Math.min(100, Math.max(0, Math.round(v))) : null; }) });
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
    if (Array.isArray(body.facts)) return await itemFacts(body.facts, gkey, res);
    if (body.look && typeof body.look === 'object') return await lookAt(body.look, gkey, res);
    if (body.learn && typeof body.learn === 'object') return await stylistLearn(body.learn, gkey, res);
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
