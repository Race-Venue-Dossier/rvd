// Gegenhang-Positionen (Team FEA → Gegenhang, Vonsie 12.12.2026).
// Quelle: monday-Board «RVD Gegenhang» (privat, wird dort von den Verantwortlichen gepflegt):
//   ein Element pro Venue, Unterelemente = Standorte, Fotos/PDFs in den Datei-Spalten.
//   Status «Entwurf» blendet ein Venue aus. Bildlegenden: eine Zeile pro Foto, gleiche Reihenfolge wie die Dateien.
//   node scripts/gh.mjs prep    → ghtmp/gh.json, ghtmp/todo.json und die noch fehlenden Dateien
//   python3 scripts/gh_img.py   → Fotos verkleinern (ghtmp/<id>.jpg)
//   node scripts/gh.mjs store   → monasset/<id>.enc und data/gh.enc (alles verschlüsselt), alte Gegenhang-Dateien räumen
// Die Materialliste «Gegenhang-Set» bleibt aus der Datei «gegenhang_rvd.json» (Element «Gegenhangkameras», Board «Products»).
import fs from 'node:fs';
import crypto from 'node:crypto';
const TOKEN = process.env.MONDAY_TOKEN, PASS = process.env.RVD_PASS, MODE = process.argv[2] || 'prep';
const BOARD = 18443922761, SETITEM = 18021249954, MAXNEW = 60;
const EDIT = 'https://swiss-ski.monday.com/boards/' + BOARD;
const VC = { show: 'color_mm9zyqxd', sub: 'text_mm9zv5r1', nat: 'text_mm9zpm1v', kurz: 'long_text_mm9zt1x1', cov: 'text_mm9zmyy3', dist: 'text_mm9ztq63', bw: 'text_mm9zndg7',
  acc: 'text_mm9zbznc', netz: 'text_mm9zfd85', stand: 'text_mm9zczey', hin: 'long_text_mm9zhne6', ort: 'text_mm9zsaa1', park: 'text_mm9zepd1', parkN: 'text_mm9z1zkv', file: 'file_mm9zzaa0', cap: 'long_text_mm9z174y', upd: 'pulse_updated_mm9zk3ex' };
const PC = { ab: 'text_mm9zs4jv', zu: 'long_text_mm9ztaja', si: 'long_text_mm9zdkj1', gps: 'text_mm9ztgmq', alt: 'text_mm9zm2f9', altN: 'text_mm9zsfnj', park: 'text_mm9zkgqc', parkN: 'text_mm9zvvz9',
  dist: 'text_mm9zvqfm', bw: 'text_mm9zs4hg', cam: 'text_mm9z1wmz', zeit: 'text_mm9zv4qd', netz: 'long_text_mm9zw370', wer: 'text_mm9zpa4g', stand: 'text_mm9zqvze', hin: 'long_text_mm9z51k8',
  links: 'long_text_mm9zya48', file: 'file_mm9zz7gc', cap: 'long_text_mm9zspb5', upd: 'pulse_updated_mm9ze7pf' };
const IMGX = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'heif'];
if (!PASS || !fs.existsSync('key.json')) { console.log('gh: nichts zu tun'); process.exit(0); }
const kj = JSON.parse(fs.readFileSync('key.json', 'utf8'));
const K = crypto.pbkdf2Sync(PASS, Buffer.from(kj.salt, 'base64'), kj.iter, 32, 'sha256');
const enc = b => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', K, iv); return Buffer.concat([iv, c.update(b), c.final(), c.getAuthTag()]); };
const dec = b => { const d = crypto.createDecipheriv('aes-256-gcm', K, b.subarray(0, 12)); d.setAuthTag(b.subarray(b.length - 16)); return Buffer.concat([d.update(b.subarray(12, b.length - 16)), d.final()]); };
const num = x => /^\d{1,15}$/.test(String(x)) ? String(x) : null;
const readCur = () => { try { return JSON.parse(dec(fs.readFileSync('data/gh.enc')).toString()); } catch (e) { return null; } };
// alle Dateien, die der Inhalt braucht: Fotos (img) und PDFs
function refs(j) {
  const R = new Map(), add = (id, img) => { id = num(id); if (id && !R.has(id)) R.set(id, img); };
  if (j.set && j.set.pdf) add(j.set.pdf, false);
  for (const v of j.venues || []) {
    for (const im of v.img || []) add(im.id, true);
    for (const f of v.files || []) add(f.id, false);
    for (const p of v.pos || []) { for (const im of p.img || []) add(im.id, true); for (const f of p.files || []) add(f.id, false); }
  }
  return R;
}
async function gql(query, variables) {
  const r = await fetch('https://api.monday.com/v2', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: TOKEN, 'API-Version': '2024-10' }, body: JSON.stringify({ query, variables }) });
  const j = await r.json();
  if (!r.ok || j.errors) throw new Error(JSON.stringify(j.errors || j).slice(0, 300));
  return j.data;
}
// ── Board lesen und in die Form der Seite bringen ──
const txt = s => String(s == null ? '' : s).replace(/\r/g, '').trim();
const lines = s => txt(s).split('\n').map(x => x.replace(/^\s*[-•·–]\s+/, '').trim()).filter(Boolean);
// «46.6050, 7.9220», auch aus einem Google-Maps-Link (…@46.6050,7.9220… oder …query=46.6050,7.9220)
export function ll(s) {
  s = txt(s); if (!s) return null;
  let m = /(-?\d{1,3}\.\d+)\s*[,;\s]\s*(-?\d{1,3}\.\d+)/.exec(s);
  if (!m && s.indexOf('.') < 0) { const k = /^(-?\d{1,3}),(\d+)\s*[;\s]\s*(-?\d{1,3}),(\d+)$/.exec(s); if (k) m = [0, k[1] + '.' + k[2], k[3] + '.' + k[4]]; }
  if (!m) return null;
  const a = +m[1], b = +m[2];
  return Math.abs(a) <= 90 && Math.abs(b) <= 180 && (a || b) ? [a, b] : null;
}
const slug = s => txt(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
function fileList(it, colId, caps) {
  const cv = (it.column_values || []).find(c => c.id === colId), ext = new Map((it.assets || []).map(a => [String(a.id), String(a.file_extension || '').replace(/[^a-z0-9]/gi, '').toLowerCase()]));
  let fl = []; try { fl = (JSON.parse((cv && cv.value) || '{}').files) || []; } catch (e) {}
  const img = [], files = [], cap = lines(caps);
  for (const f of fl) {
    const id = num(f.assetId); if (!id) continue;
    const nm = txt(f.name), x = ext.get(id) || (/\.([a-z0-9]{2,5})$/i.exec(nm) || [0, ''])[1].toLowerCase();
    if (x === 'pdf') files.push({ id: Number(id), n: nm.replace(/\.pdf$/i, '') || 'PDF' });
    else if (IMGX.includes(x)) img.push({ id: Number(id), c: cap[img.length] || '' });
  }
  return { img, files };
}
// letzte Änderung eines Elements: Spalte «Zuletzt geändert» (mit Person), sonst updated_at des Elements
function updOf(it, colId) {
  const cv = (it.column_values || []).find(c => c.id === colId); let o = {}; try { o = JSON.parse((cv && cv.value) || '{}') || {}; } catch (e) {}
  return { t: String(o.updated_at || it.updated_at || ''), uid: num(o.updater_id) || '' };
}
const chDate = t => { const d = new Date(t); return isNaN(d) ? '' : d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' }); };
export function build(items, warn) {
  const V = [], used = new Set();
  for (const it of items) {
    const c = {}; for (const cv of it.column_values || []) c[cv.id] = txt(cv.text);
    const name = txt(it.name); if (!name || /^entwurf$/i.test(c[VC.show])) continue;
    const sub = c[VC.sub], tag = name + (sub ? ' ' + sub : '');
    let id = slug(tag) || 'v' + it.id; if (used.has(id)) id += '-' + it.id; used.add(id);
    const f = fileList(it, VC.file, c[VC.cap]);
    const v = { id, mid: String(it.id), n: name, nat: /^[A-Za-z]{3}$/.test(c[VC.nat]) ? c[VC.nat].toUpperCase() : '', sp: 'a', kurz: c[VC.kurz], cov: c[VC.cov], dist: c[VC.dist], bw: c[VC.bw], acc: c[VC.acc], netz: c[VC.netz], stand: c[VC.stand], hin: lines(c[VC.hin]), img: f.img, files: f.files, pos: [] };
    if (sub) v.sub = sub;
    let up = updOf(it, VC.upd);
    const ort = ll(c[VC.ort]); if (ort) v.ort = ort; else warn.push(tag + ': «GPS Ortschaft» ' + (c[VC.ort] ? 'nicht lesbar' : 'fehlt') + ' (Karte ohne Ausschnitt)');
    const pk = ll(c[VC.park]); if (pk) { v.park = pk; v.parkN = c[VC.parkN]; } else if (c[VC.park]) warn.push(tag + ': «GPS Parkplatz» nicht lesbar');
    for (const s of it.subitems || []) {
      const d = {}; for (const cv of s.column_values || []) d[cv.id] = txt(cv.text);
      const pn = txt(s.name); if (!pn) continue;
      const pf = fileList(s, PC.file, d[PC.cap]), pu = updOf(s, PC.upd); if (pu.t > up.t) up = pu;
      const p = { n: pn, mid: String(s.id), ab: d[PC.ab], zu: d[PC.zu], si: d[PC.si], dist: d[PC.dist], bw: d[PC.bw], cam: d[PC.cam], zeit: d[PC.zeit], netz: d[PC.netz], wer: d[PC.wer], stand: d[PC.stand], hin: lines(d[PC.hin]), img: pf.img, files: pf.files, alt: [], links: [] };
      for (const [k, lab] of [['gps', 'GPS Standort'], ['alt', 'GPS Alternative'], ['park', 'GPS Parkplatz']]) {
        const g = ll(d[PC[k]]);
        if (!g) { if (d[PC[k]]) warn.push(tag + ' · ' + pn + ': «' + lab + '» nicht lesbar'); continue; }
        if (k === 'gps') p.gps = g; else if (k === 'alt') p.alt.push({ n: d[PC.altN] || 'Alternative', gps: g }); else { p.park = g; p.parkN = d[PC.parkN]; }
      }
      for (const l of lines(d[PC.links])) {
        const m = /(https:\/\/\S+)/.exec(l); if (!m) continue;
        p.links.push({ t: l.slice(0, m.index).replace(/[|:\s]+$/, '').trim() || 'Link', u: m[1] });
      }
      v.pos.push(p);
    }
    if (up.t) v.upd = { t: up.t, d: chDate(up.t), uid: up.uid };
    V.push(v);
  }
  V.sort((a, b) => (a.n + ' ' + (a.sub || '')).localeCompare(b.n + ' ' + (b.sub || ''), 'de'));
  return V;
}
async function readBoard() {
  const F = 'cursor items { id name updated_at column_values { id text value } assets { id file_extension } subitems { id name updated_at column_values { id text value } assets { id file_extension } } }';
  let d = await gql('query($b:[ID!]){ boards(ids:$b){ items_page(limit:50){ ' + F + ' } } }', { b: [BOARD] });
  const b = d.boards && d.boards[0]; if (!b) throw new Error('Board ' + BOARD + ' nicht lesbar (Zugriff des Tokens prüfen)');
  let pg = b.items_page; const items = [...pg.items];
  while (pg.cursor) { d = await gql('query($c:String!){ next_items_page(limit:50, cursor:$c){ ' + F + ' } }', { c: pg.cursor }); pg = d.next_items_page; items.push(...pg.items); }
  return items;
}
async function setFromFile() {
  const d = await gql('query($id:[ID!]){ items(ids:$id){ assets{ id name public_url } } }', { id: [SETITEM] });
  const f = ((d.items[0] || {}).assets || []).filter(a => /^gegenhang_rvd.*\.json$/i.test(a.name || '')).sort((a, b) => Number(b.id) - Number(a.id))[0];
  if (!f) return null;
  const r = await fetch(f.public_url); if (!r.ok) return null;
  return JSON.parse(Buffer.from(await r.arrayBuffer()).toString('utf8')).set || null;
}
async function prep() {
  if (!TOKEN) { console.log('gh: MONDAY_TOKEN fehlt'); return; }
  const cur = readCur(), items = await readBoard(), warn = [];
  const venues = build(items, warn);
  if (!venues.length) { console.log('gh: Board ohne Venues, alter Stand bleibt'); return; }
  // Stand der Seite = jüngste Änderung an einem sichtbaren Venue; Namen der Bearbeitenden nachschlagen
  let last = ''; for (const v of venues) if (v.upd && v.upd.t > last) last = v.upd.t;
  const uids = [...new Set(venues.map(v => v.upd && v.upd.uid).filter(Boolean))], who = new Map();
  if (uids.length) { try { const u = await gql('query($ids:[ID!]){ users(ids:$ids){ id name } }', { ids: uids }); for (const x of u.users || []) who.set(String(x.id), txt(x.name)); } catch (e) { console.log('gh: Namen nicht lesbar'); } }
  for (const v of venues) if (v.upd) { const by = who.get(v.upd.uid); v.upd = by ? { d: v.upd.d, by } : { d: v.upd.d }; }
  let set = cur && cur.set; if (!set) { try { set = await setFromFile(); } catch (e) { set = null; } }
  const j = { v: 2, stand: chDate(last) || last.slice(0, 10), quelle: 'monday-Board «RVD Gegenhang»', edit: EDIT, venues, warn: warn.slice(0, 40) };
  if (set) j.set = set;
  j._h = crypto.createHash('sha256').update(JSON.stringify(j)).digest('hex');
  const R = refs(j), miss = [...R.keys()].filter(id => !fs.existsSync('monasset/' + id + '.enc'));
  if (cur && cur._h === j._h && !miss.length) { console.log('gh: aktuell (' + venues.length + ' Venues)'); return; }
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
  if (cur && cur._h === j._h && !todo.length) { fs.rmSync('ghtmp', { recursive: true, force: true }); console.log('gh: unverändert,', miss.length, 'Dateien weiterhin nicht ladbar'); return; }
  if (warn.length) console.log('gh: ' + warn.length + ' Eingaben nicht lesbar oder unvollständig');
  fs.writeFileSync('ghtmp/gh.json', JSON.stringify(j));
  fs.writeFileSync('ghtmp/todo.json', JSON.stringify(todo));
}
function store() {
  if (!fs.existsSync('ghtmp/gh.json')) return;
  const j = JSON.parse(fs.readFileSync('ghtmp/gh.json', 'utf8')), todo = JSON.parse(fs.readFileSync('ghtmp/todo.json', 'utf8')), cur = readCur();
  fs.mkdirSync('monasset', { recursive: true }); fs.mkdirSync('data', { recursive: true });
  let n = 0, gone = 0;
  for (const t of todo) {
    const id = num(t.id); if (!id) continue;
    const small = 'ghtmp/' + id + '.jpg', raw = 'ghtmp/' + id + '.' + t.ext, f = t.img && fs.existsSync(small) ? small : raw;
    if (!fs.existsSync(f)) continue;
    fs.writeFileSync('monasset/' + id + '.enc', enc(fs.readFileSync(f))); n++;
  }
  // Dateien, die nur der Gegenhang-Inhalt brauchte und die jetzt nirgends mehr vorkommen, entfernen (erst wenn alles Neue da ist)
  const now = [...refs(j).keys()], old = cur ? (Array.isArray(cur._ids) ? cur._ids.map(num).filter(Boolean) : [...refs(cur).keys()]) : [];
  const complete = now.every(id => fs.existsSync('monasset/' + id + '.enc'));
  if (complete) { for (const id of old) if (!now.includes(id) && fs.existsSync('monasset/' + id + '.enc')) { fs.rmSync('monasset/' + id + '.enc'); gone++; } j._ids = now; }
  else j._ids = [...new Set([...old, ...now])];
  j._at = Date.now();
  fs.writeFileSync('data/gh.enc', enc(Buffer.from(JSON.stringify(j))));
  fs.rmSync('ghtmp', { recursive: true, force: true });
  console.log('gh: gespeichert,', j.venues.length, 'Venues,', n, 'Dateien neu,', gone, 'alte entfernt');
}
if (MODE === 'prep' || MODE === 'store') {
  try { if (MODE === 'store') store(); else await prep(); }
  catch (e) { console.log('gh: Fehler,', String(e.message || e).slice(0, 300)); fs.rmSync('ghtmp', { recursive: true, force: true }); }
}
