// Gegenhang-Positionen (Team FEA → Gegenhang, Vonsie 12.12.2026).
// Quelle: Datei «gegenhang_rvd.json» beim monday-Element «Gegenhangkameras» (Board «Products», Spalte «Medien»).
// Die Datei enthält die aufbereiteten Texte und die Asset-Nummern der Fotos/PDFs aus dem monday-Dokument «Gegenhangkamera».
//   node scripts/gh.mjs prep    → ghtmp/gh.json, ghtmp/todo.json und die noch fehlenden Dateien (höchstens 20 pro Lauf)
//   python3 scripts/gh_img.py   → Fotos verkleinern (ghtmp/<id>.jpg)
//   node scripts/gh.mjs store   → monasset/<id>.enc und data/gh.enc (alles verschlüsselt)
// Neuer Inhalt: neue «gegenhang_rvd.json» in monday hochladen (die neueste Datei gilt), dann Abgleich starten.
import fs from 'node:fs';
import crypto from 'node:crypto';
const TOKEN = process.env.MONDAY_TOKEN, PASS = process.env.RVD_PASS, MODE = process.argv[2] || 'prep';
const ITEM = 18021249954, MAXNEW = 20;
if (!PASS || !fs.existsSync('key.json')) { console.log('gh: nichts zu tun'); process.exit(0); }
const kj = JSON.parse(fs.readFileSync('key.json', 'utf8'));
const K = crypto.pbkdf2Sync(PASS, Buffer.from(kj.salt, 'base64'), kj.iter, 32, 'sha256');
const enc = b => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', K, iv); return Buffer.concat([iv, c.update(b), c.final(), c.getAuthTag()]); };
const dec = b => { const d = crypto.createDecipheriv('aes-256-gcm', K, b.subarray(0, 12)); d.setAuthTag(b.subarray(b.length - 16)); return Buffer.concat([d.update(b.subarray(12, b.length - 16)), d.final()]); };
const num = x => /^\d{1,15}$/.test(String(x)) ? String(x) : null;
// alle Dateien, die der Inhalt braucht: Fotos (img) und PDFs
function refs(j) {
  const R = new Map(), add = (id, img) => { id = num(id); if (id && !R.has(id)) R.set(id, img); };
  if (j.set && j.set.pdf) add(j.set.pdf, false);
  for (const v of j.venues || []) {
    for (const im of v.img || []) add(im.id, true);
    for (const f of v.files || []) add(f.id, false);
    for (const p of v.pos || []) for (const im of p.img || []) add(im.id, true);
  }
  return R;
}
async function gql(query, variables) {
  const r = await fetch('https://api.monday.com/v2', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: TOKEN, 'API-Version': '2024-10' }, body: JSON.stringify({ query, variables }) });
  const j = await r.json();
  if (!r.ok || j.errors) throw new Error(JSON.stringify(j.errors || j).slice(0, 300));
  return j.data;
}
async function prep() {
  if (!TOKEN) { console.log('gh: MONDAY_TOKEN fehlt'); return; }
  let cur = null; try { cur = JSON.parse(dec(fs.readFileSync('data/gh.enc')).toString()); } catch (e) {}
  const d = await gql('query($id:[ID!]){ items(ids:$id){ assets{ id name public_url } } }', { id: [ITEM] });
  const files = ((d.items[0] || {}).assets || []).filter(a => /^gegenhang_rvd.*\.json$/i.test(a.name || '')).sort((a, b) => Number(b.id) - Number(a.id));
  if (!files.length) { console.log('gh: keine gegenhang_rvd.json in monday (Element ' + ITEM + ')'); return; }
  const src = files[0];
  let j;
  if (cur && cur._src === String(src.id)) j = cur;
  else {
    const r = await fetch(src.public_url); if (!r.ok) throw new Error('Inhalt nicht geladen: ' + r.status);
    j = JSON.parse(Buffer.from(await r.arrayBuffer()).toString('utf8'));
    if (!Array.isArray(j.venues) || !j.venues.length) throw new Error('gegenhang_rvd.json ohne Venues');
    j._src = String(src.id);
  }
  const R = refs(j), miss = [...R.keys()].filter(id => !fs.existsSync('monasset/' + id + '.enc'));
  if (cur && cur._src === j._src && !miss.length) { console.log('gh: aktuell (' + j.venues.length + ' Venues)'); return; }
  fs.mkdirSync('ghtmp', { recursive: true });
  const todo = [];
  if (miss.length) {
    const take = miss.slice(0, MAXNEW);
    const a = await gql('query($ids:[ID!]!){ assets(ids:$ids){ id file_extension public_url } }', { ids: take });
    await Promise.all((a.assets || []).map(async f => {
      const id = num(f.id), ext = String(f.file_extension || '').replace(/[^a-z0-9]/gi, '').toLowerCase(); if (!id || !ext || !R.has(id)) return;
      try { const r = await fetch(f.public_url); if (!r.ok) throw new Error(r.status); fs.writeFileSync('ghtmp/' + id + '.' + ext, Buffer.from(await r.arrayBuffer())); todo.push({ id, ext, img: R.get(id) && ext !== 'pdf' }); }
      catch (e) { console.log('gh: Datei nicht geladen', id, String(e).slice(0, 60)); }
    }));
    console.log('gh:', todo.length, 'neue Dateien,', miss.length - take.length, 'folgen im nächsten Lauf');
  }
  fs.writeFileSync('ghtmp/gh.json', JSON.stringify(j));
  fs.writeFileSync('ghtmp/todo.json', JSON.stringify(todo));
}
function store() {
  if (!fs.existsSync('ghtmp/gh.json')) return;
  const j = JSON.parse(fs.readFileSync('ghtmp/gh.json', 'utf8')), todo = JSON.parse(fs.readFileSync('ghtmp/todo.json', 'utf8'));
  fs.mkdirSync('monasset', { recursive: true }); fs.mkdirSync('data', { recursive: true });
  let n = 0;
  for (const t of todo) {
    const id = num(t.id); if (!id) continue;
    const small = 'ghtmp/' + id + '.jpg', raw = 'ghtmp/' + id + '.' + t.ext, f = t.img && fs.existsSync(small) ? small : raw;
    if (!fs.existsSync(f)) continue;
    fs.writeFileSync('monasset/' + id + '.enc', enc(fs.readFileSync(f))); n++;
  }
  j._at = Date.now();
  fs.writeFileSync('data/gh.enc', enc(Buffer.from(JSON.stringify(j))));
  fs.rmSync('ghtmp', { recursive: true, force: true });
  console.log('gh: gespeichert,', j.venues.length, 'Venues,', n, 'Dateien neu');
}
try { if (MODE === 'store') store(); else await prep(); }
catch (e) { console.log('gh: Fehler,', String(e.message || e).slice(0, 300)); fs.rmSync('ghtmp', { recursive: true, force: true }); }
