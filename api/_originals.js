// The photos as they were taken, kept so a background removal can be corrected later. Not a Vercel function (the name starts with "_").
// They can show a room or a person, so they stay in their own private bucket: only /api/items hands them out, and only to the owner.
// Each is stored as "<item id>/<og>"; the piece (or its changed photo) carries the same og, which says which original belongs to it.
const BUCKET = 'closet-originals';

module.exports = (root, service) => {
  const auth = { apikey: service, Authorization: `Bearer ${service}` }, json = { ...auth, 'Content-Type': 'application/json' };
  const object = `${root}/storage/v1/object`;
  const fail = async (what, r) => { throw new Error(`${what} said ${r.status}: ${(await r.text()).slice(0, 160)}`); };
  const drop = async paths => { const r = await fetch(`${object}/${BUCKET}`, { method: 'DELETE', headers: json, body: JSON.stringify({ prefixes: paths }) }); if (!r.ok) await fail('Removing the original', r); };
  return {
    async save(path, type, bytes) {
      const put = () => fetch(`${object}/${BUCKET}/${path}`, { method: 'POST', headers: { ...auth, 'Content-Type': type, 'x-upsert': 'true' }, body: bytes });
      let r = await put();
      if (r.status === 404 || r.status === 400) { // the first original ever: make the private bucket
        const made = await fetch(`${root}/storage/v1/bucket`, { method: 'POST', headers: json, body: JSON.stringify({ id: BUCKET, name: BUCKET, public: false }) });
        if (!made.ok && !/already exists|duplicate/i.test(await made.clone().text())) await fail('Making the originals folder', made);
        r = await put();
      }
      if (!r.ok) await fail('Photo storage', r);
    },
    // The photo as a data URL, or null when there is none
    async read(path) {
      const r = await fetch(`${object}/authenticated/${BUCKET}/${path}`, { headers: auth });
      if (!r.ok) { if (/not found/i.test(await r.clone().text())) return null; await fail('Photo storage', r); }
      return `data:${r.headers.get('content-type')};base64,${Buffer.from(await r.arrayBuffer()).toString('base64')}`;
    },
    remove: path => drop([path]),
    // Every original of a piece, when the piece itself is deleted
    async removeAll(id) {
      const r = await fetch(`${object}/list/${BUCKET}`, { method: 'POST', headers: json, body: JSON.stringify({ prefix: id, limit: 100, offset: 0 }) });
      if (!r.ok) { if (/not found/i.test(await r.clone().text())) return; await fail('Photo storage', r); }
      const names = (await r.json()).map(f => `${id}/${f.name}`);
      if (names.length) await drop(names);
    },
  };
};
