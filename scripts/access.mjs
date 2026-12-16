// Zugriffe pro Person: Daten nach Bereich (Männer/Frauen × Speed/Technik) aufteilen und je Bereich verschlüsseln,
// dazu ein Schlüsselbund (data/keyring.json), in dem jede Person nur die Schlüssel ihrer Bereiche bekommt –
// verschlüsselt mit ihrem eigenen Passwort aus der Login-Liste (Supabase, gleiche Logins wie Gate-to-Gate).
//
// Läuft in der GitHub Action nach dem monday-Sync. Braucht RVD_PASS (Hauptschlüssel) und SUPABASE_SERVICE_KEY
// (nur lesen der Tabelle «logins»). Ohne SUPABASE_SERVICE_KEY passiert nichts (die Seite bleibt beim Team-Passwort).
// Lokal testbar mit LOGINS_FILE=<json> und RVD_ROOT=<ordner>.
//
// Bereiche: MS Männer Speed · MT Männer Technik · WS Frauen Speed · WT Frauen Technik.
// Admins (Rolle admin/direktor) bekommen den Hauptschlüssel und sehen alles wie bisher.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';

const ROOT = process.env.RVD_ROOT || '.';
const PASS = process.env.RVD_PASS;
const SUPA = 'https://sswtnkwqkmokozrcqrxf.supabase.co';
const P = p => path.join(ROOT, p);
const note = m => console.log(process.env.GITHUB_ACTIONS ? '::notice title=Zugriffe::' + m : 'Zugriffe: ' + m);
if (!PASS) { console.log('Zugriffe: RVD_PASS fehlt'); process.exit(0); }

// ── Regeln: Gruppe aus der Login-Liste → Bereiche ──
const SEGS = ['MS', 'MT', 'WS', 'WT'];
// Personen, die Männer und Frauen sehen dürfen (ohne FEA-Seiten). Nur als Hash, weil das Repo öffentlich ist
// (Härtung 15.12.2026): sha256('rvd-n:' + Namensteil klein). Neue Person: Hash des Nachnamens ergänzen.
const ALL_H = new Set(['c50a0507106ab270aa58a468d118820d1085c4f1f4a507b106bb58ab8e21ce7a', '96ecbc953a5bdbe3402774b101e09d7e7e17c5b71c1aa8ff98e630ae5850dedc']);
const ALL_NAMES = { test: n => String(n || '').toLowerCase().split(/[^a-zäöüéèàç]+/).some(w => w && ALL_H.has(crypto.createHash('sha256').update('rvd-n:' + w).digest('hex'))) };
function rules(groups) {
  const s = new Set();
  for (const g0 of groups) {
    const g = g0.trim();
    if (/^Männer\b/i.test(g)) {
      if (/Speed\s*$/i.test(g)) s.add('MS');
      else if (/\b(GS|SL)\s*$/i.test(g)) s.add('MT');
      else if (/Nachwuchs/i.test(g)) { s.add('MS'); s.add('MT'); }
    } else if (/^Frauen\b/i.test(g)) {
      if (/Mastery WC 1\s*$/i.test(g)) s.add('WS');
      else if (/Mastery WC [23]\s*$/i.test(g)) s.add('WT');
      else if (/Elite (EC|Nachwuchs)/i.test(g)) { s.add('WS'); s.add('WT'); }
    }
  }
  return SEGS.filter(x => s.has(x));
}
function normRow(r) {
  const name = String(r.name || ((r.vorname || '') + ' ' + (r.nachname || ''))).trim();
  const email = String(r.email || r.mail || '').trim().toLowerCase();
  const role = String(r.role || r.rolle || '').trim();
  const pw = String(r.password ?? r.passwort ?? '');
  const gr = r.groups ?? r.gruppen ?? r.team ?? '';
  const groups = Array.isArray(gr) ? gr.map(String) : String(gr).split(/[,;\n]/).map(x => x.trim()).filter(Boolean);
  return { name, email, role, pw, groups };
}
export function accessOf(u) {
  if (ALL_NAMES.test(u.name)) return { admin: false, segs: SEGS.slice() };   // vor der Admin-Regel: auch mit Rolle «Direktor» keine FEA-Seiten
  if (/admin|direktor/i.test(u.role)) return { admin: true, segs: SEGS.slice() };
  return { admin: false, segs: rules(u.groups) };
}

// ── Krypto (gleiches Format wie die Seite: IV 12 Byte + AES-256-GCM + Tag) ──
const kj = JSON.parse(fs.readFileSync(P('key.json'), 'utf8'));
const K = crypto.pbkdf2Sync(PASS, Buffer.from(kj.salt, 'base64'), kj.iter, 32, 'sha256');
function enc(key, buf) { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv); return Buffer.concat([iv, c.update(buf), c.final(), c.getAuthTag()]); }
function dec(key, b) { const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12)); d.setAuthTag(b.subarray(b.length - 16)); return Buffer.concat([d.update(b.subarray(12, b.length - 16)), d.final()]); }
if (dec(K, Buffer.from(kj.check, 'base64')).toString() !== 'rvd-ok') { console.log('Zugriffe: RVD_PASS passt nicht zu key.json'); process.exit(1); }
// Schlüssel-Wechsel (Vonsie, 27.10.2026): verliert jemand einen Bereich (aus der Login-Liste gefallen oder Gruppe geändert),
// bekommt dieser Bereich eine neue Epoche und damit einen neuen Schlüssel. Wer noch dabei ist, meldet sich einmal neu an.
const STATE = P('data/seg/state.json');
let state = { f: {} }; try { state = JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch (e) {}
state.ep = state.ep || {};
const tagOf = name => state.ep[name] ? name + '#' + state.ep[name] : name;
const epTag = name => name && state.ep[name] ? '#' + state.ep[name] : '';   // in den Prüfsummen: ohne Wechsel gleich wie bisher
const subKey = name => Buffer.from(crypto.hkdfSync('sha256', K, Buffer.from('rvd-access'), Buffer.from(tagOf(name)), 32));
const fp = buf => crypto.createHmac('sha256', K).update(buf).digest('hex').slice(0, 24);

// ── Login-Liste ──
let rows = [];
if (process.env.LOGINS_FILE) rows = JSON.parse(fs.readFileSync(process.env.LOGINS_FILE, 'utf8'));
else if (process.env.SUPABASE_SERVICE_KEY) {
  const k = process.env.SUPABASE_SERVICE_KEY;
  const r = await fetch(SUPA + '/rest/v1/logins?select=*', { headers: { apikey: k, Authorization: 'Bearer ' + k, Accept: 'application/json' } });
  if (!r.ok) { note('Login-Liste nicht geladen (' + r.status + ')'); process.exit(0); }
  rows = await r.json();
  console.log('Login-Liste Spalten: ' + Object.keys(rows[0] || {}).join(', '));  // nur Spaltennamen, keine Werte (Vonsie, 16.12.2026)
} else { console.log('Zugriffe: SUPABASE_SERVICE_KEY fehlt – persönliche Logins noch nicht aktiv'); process.exit(0); }
// ── Aktivierung (Vonsie, 16.12.2026): Admins/Direktor und die Sonderpersonen (Männer+Frauen) sind immer aktiv.
//    Alle anderen Logins brauchen im privaten monday-Board «RVD Benutzer» das Häkchen «aktiv»; «Bereich» schränkt ein.
//    Neue Logins trägt die Action dort inaktiv ein. Ist das Board nicht lesbar, bleibt alles beim letzten Stand (kein Schreiben).
const UBOARD = 18444413086, MT = process.env.MONDAY_TOKEN;
const BLAB = { 'Männer Speed': 'MS', 'Männer Technik': 'MT', 'Frauen Speed': 'WS', 'Frauen Technik': 'WT' };
const nkey = n => String(n || '').toLowerCase().normalize('NFC').split(/[^a-zäöüéèàçëï0-9]+/).filter(Boolean).sort().join(' ');
const alwaysOn = u => u.admin || ALL_NAMES.test(u.name);
async function mgql(q, v) {
  const r = await fetch('https://api.monday.com/v2', { method: 'POST', headers: { Authorization: MT, 'Content-Type': 'application/json', 'API-Version': '2024-10' }, body: JSON.stringify({ query: q, variables: v || {} }) });
  const j = await r.json(); if (j.errors || !j.data) throw new Error(JSON.stringify(j.errors || j).slice(0, 200)); return j.data;
}
const ub = new Map();
if (process.env.ACT_FILE) for (const it of JSON.parse(fs.readFileSync(process.env.ACT_FILE, 'utf8'))) ub.set(nkey(it.n), it);
else {
  if (!MT) { note('MONDAY_TOKEN fehlt – Aktivierung nicht lesbar, Zugriffe bleiben beim letzten Stand'); process.exit(0); }
  try {
    let cur = null, first = true;
    while (first || cur) {
      const d = first ? await mgql('query{boards(ids:[' + UBOARD + ']){items_page(limit:200){cursor items{id name column_values(ids:["aktiv","bereich","stand"]){id text}}}}}')
                      : await mgql('query($c:String!){next_items_page(limit:200,cursor:$c){cursor items{id name column_values(ids:["aktiv","bereich","stand"]){id text}}}}', { c: cur });
      const pg = first ? d.boards[0].items_page : d.next_items_page; first = false; cur = pg.cursor;
      for (const it of pg.items) { const cv = Object.fromEntries(it.column_values.map(c => [c.id, c.text || ''])); ub.set(nkey(it.name), { id: it.id, n: it.name, on: cv.aktiv === 'v', st: cv.stand, b: cv.bereich.split(',').map(x => BLAB[x.trim()]).filter(Boolean) }); }
    }
  } catch (e) { note('Board «RVD Benutzer» nicht lesbar (' + e.message + ') – Zugriffe bleiben beim letzten Stand'); process.exit(0); }
}
// Skicross/SBX/SB Alpin gehören nicht ins RVD (Vonsie, 16.12.2026): Coach-Logins mit einer solchen Gruppe und ohne Ski-Alpin-Gruppe
// werden ganz ignoriert (keine Board-Zeile, nicht auf der Benutzerseite). In der Login-Liste von Gate-to-Gate bleiben sie.
const XG = /skicross|\bsbx\b|\bsb\s*alpin/i;   // SB Alpin = Snowboard Alpin (Vonsie, 16.12.2026)
const outOfScope = u => !(/admin|direktor/i.test(u.role) || ALL_NAMES.test(u.name)) && u.groups.some(g => XG.test(g)) && !rules(u.groups).length;
const all = rows.map(normRow).filter(u => u.email && u.pw && !outOfScope(u)).map(u => ({ ...u, ...accessOf(u) }));
// Verwalter (Luca, Björn, Demian; nur als Hash) lassen sich nie abschalten. Admins/Direktor sind standardmässig aktiv,
// lassen sich aber im Board abschalten (Häkchen weg) – Vonsie, 16.12.2026.
const MGR_H = new Set(['34935d965e422c929eb16eaee9a689b091f555f8acb290dd41a9d9d97378a157', '53176fa71c8c0390ca6d6594079d135241c689c0f679fe974bc782933aead416', 'f3ccbd76c5d81623e237ffa2843288361fc03d14c87f49a52a732c2061681ed5']);
const isMgr = n => String(n || '').toLowerCase().split(/[^a-zäöüéèàç]+/).some(w => w && MGR_H.has(crypto.createHash('sha256').update('rvd-n:' + w).digest('hex')));
for (const u of all) {
  if (alwaysOn(u)) { const e = ub.get(nkey(u.name)); u.mid = e ? e.id : null; u.mgr = isMgr(u.name); u.act = (e && !e.on && !u.mgr) ? 'aus' : 'fix'; continue; }
  const e = ub.get(nkey(u.name)); u.mid = e ? e.id : null; u.gs = u.segs.slice(); u.ob = e && e.b ? e.b : [];
  if (!e || !e.on) { u.act = 'aus'; if (u.ob.length) u.segs = SEGS.filter(x => u.ob.includes(x)); continue; }
  u.act = 'an'; if (e.b && e.b.length) u.segs = SEGS.filter(x => e.b.includes(x));
}
// Neue Logins inaktiv ins Board eintragen (höchstens 60 pro Lauf)
if (MT && !process.env.ACT_FILE) {
  const seen = new Set(), todo = all.filter(u => !u.mid && !seen.has(nkey(u.name)) && seen.add(nkey(u.name))).slice(0, 60);
  const today = new Date().toISOString().slice(0, 10).split('-').reverse().join('.');
  for (const u of todo) {
    try { const d = await mgql('mutation($b:ID!,$n:String!,$v:JSON!){create_item(board_id:$b,item_name:$n,column_values:$v){id}}', { b: UBOARD, n: u.name, v: JSON.stringify(u.act === 'fix' ? { aktiv: { checked: 'true' }, gruppe: (u.role || 'Admin').slice(0, 60), stand: 'Admin · aktiv' } : { gruppe: u.groups.join(', ').slice(0, 200), stand: 'neu eingetragen ' + today }) }); u.mid = d.create_item.id; }
    catch (e) { note('Eintrag ins Board fehlgeschlagen: ' + e.message); break; }
  }
  if (todo.length) note(todo.length + ' neue Logins ins Board «RVD Benutzer» eingetragen (Admins aktiv, Coaches inaktiv)');
}
// Zeilen von Skicross/SBX-Logins archivieren (in monday wiederherstellbar)
if (MT && !process.env.ACT_FILE) {
  const xk = new Set(rows.map(normRow).filter(outOfScope).map(u => nkey(u.name))), keep = new Set(all.map(u => nkey(u.name)));
  let nA = 0;
  for (const [k, e] of [...ub]) if (xk.has(k) && !keep.has(k)) {
    try { await mgql('mutation($i:ID!){archive_item(item_id:$i){id}}', { i: e.id }); ub.delete(k); nA++; } catch (x) { note('Archivieren fehlgeschlagen: ' + x.message); break; }
  }
  if (nA) note(nA + ' Skicross/SBX/SB-Alpin-Zeilen im Board «RVD Benutzer» archiviert');
}
// Stand pro Zeile zurückmelden (Vonsie, 16.12.2026): so sieht man im Board, was die Action tatsächlich gemacht hat
if (MT && !process.env.ACT_FILE) {
  const SEGN = { MS: 'Männer Speed', MT: 'Männer Technik', WS: 'Frauen Speed', WT: 'Frauen Technik' };
  const byK = new Map(); for (const u of all) if (!byK.has(nkey(u.name))) byK.set(nkey(u.name), u);
  const raw = new Set(rows.map(normRow).map(u => nkey(u.name)));
  let nUp = 0;
  for (const [k, e] of ub) {
    const u = byK.get(k);
    const want = u ? (u.act === 'fix' ? (u.mgr ? 'Admin · Verwaltung, immer aktiv' : 'Admin · aktiv') : u.admin || ALL_NAMES.test(u.name) ? 'Admin · abgeschaltet' : u.act === 'an' ? (u.segs.length ? 'aktiv · ' + u.segs.map(x => SEGN[x]).join(', ') : 'aktiv, aber kein Bereich – «Bereich» wählen') : (/^neu eingetragen/.test(e.st || '') ? e.st : 'inaktiv'))
                   : raw.has(k) ? 'Login ohne Passwort – kann sich nicht anmelden' : 'kein Login mit diesem Namen in der Login-Liste';
    if (want === (e.st || '') || nUp >= 60) continue;
    try { await mgql('mutation($b:ID!,$i:ID!,$v:String!){change_simple_column_value(board_id:$b,item_id:$i,column_id:"stand",value:$v){id}}', { b: UBOARD, i: e.id, v: want }); nUp++; } catch (x) { note('Stand nicht geschrieben: ' + x.message); break; }
  }
  if (nUp) console.log('Zugriffe: Stand bei ' + nUp + ' Zeilen im Board aktualisiert');
}
const nRaw = all.length;
const users = all.filter(u => u.act !== 'aus').filter(u => u.admin || u.segs.length);

// ── Bereiche bestimmen ──
const SPEED = new Set(['DH', 'SG', 'DHT']), TECH = new Set(['GS', 'SL', 'TP', 'GSQ', 'SLQ', 'PGS', 'PSL', 'PAR']), BOTH = new Set(['TC', 'AC']);
function areas(disc) {
  const d = String(disc || '').toUpperCase().replace(/[^A-Z]/g, '');
  if (BOTH.has(d)) return ['S', 'T'];
  if (SPEED.has(d)) return ['S'];
  if (TECH.has(d)) return ['T'];
  return null;  // unbekannt: gilt fürs ganze Event
}
function areasTxt(t) {  // monday-Texte wie «Abfahrt», «Riesenslalom», «Team-Kombination»
  t = String(t || ''); if (!t.trim()) return null;
  const a = new Set();
  if (/Kombi/i.test(t)) { a.add('S'); a.add('T'); }
  if (/Abfahrt|Super|\bDH\b|\bSG\b|Training/i.test(t)) a.add('S');
  if (/(Riesen)?[Ss]lalom|\bGS\b|\bSL\b|Parallel/.test(t.replace(/Super-?G/gi, ''))) a.add('T');
  return a.size ? [...a] : null;
}
const ok = (allow, g, ar) => ar && ar.some(x => allow.has(g + x));

// ── Filter: Kerndaten (Events + Sektoranalysen) ──
function filterCore(core, segs) {
  const allow = new Set(segs), out = { seed: { events: {}, meta: {} }, speed: {} };
  const keepIds = new Set();
  for (const [id, e] of Object.entries(core.seed.events || {})) {
    const races = (e.races || []).filter(r => ok(allow, e.g, areas(r.disc)));
    if (!races.length) continue;
    races.forEach(r => keepIds.add(String(r.id)));
    const discs = new Set(races.map(r => r.disc)), dates = new Set(races.map(r => r.d));
    const items = (e.items || []).filter(it => { const a = areas(it.disc); return a ? ok(allow, e.g, a) : true; });
    items.forEach(it => it.d && dates.add(it.d));
    out.seed.events[id] = { ...e, races, items, staff: [],
      days: (e.days || []).filter(d => dates.has(d.d)),
      pts: (e.pts || []).filter(p => !p.l || discs.has(p.l) || ok(allow, e.g, areas(p.l))),
      lf: (e.lf || []).filter(l => !l.l || (/speed/i.test(l.l) ? allow.has(e.g + 'S') : /tech/i.test(l.l) ? allow.has(e.g + 'T') : true)) };
  }
  const m = core.seed.meta || {};
  out.seed.meta = { fisSynced: m.fisSynced, gtgSynced: m.gtgSynced, archive: m.archive || [], roster: [] };
  const sp = core.speed || {}, keepR = r => ok(allow, r.g, areas(r.disc));
  out.speed.v = sp.v;
  for (const k of ['races', 'ts', 'tr']) { out.speed[k] = (sp[k] || []).filter(keepR); out.speed[k].forEach(r => keepIds.add(String(r.id))); }
  out.speed.tech = { runs: ((sp.tech || {}).runs || []).filter(keepR), res: ((sp.tech || {}).res || []).filter(keepR) };
  if (sp.tech && sp.tech.thr) out.speed.tech.thr = sp.tech.thr;
  out.speed.cs = Object.fromEntries(Object.entries(sp.cs || {}).filter(([k]) => keepIds.has(String(k))));
  for (const k of Object.keys(sp)) if (!(k in out.speed)) out.speed[k] = sp[k];   // sonstige Felder unverändert
  return out;
}
// ── Filter: monday live (ohne Einsatzplanung) ──
function filterLive(live, segs, evIds) {
  const allow = new Set(segs), o = { at: live.at };
  if (live.tech) o.tech = { items: (live.tech.items || []).filter(it => { const n = it.name || '', g = /Frauen|Damen/i.test(n) ? 'W' : /M(ä|a)nner|Herren/i.test(n) ? 'M' : ''; return g && allow.has(g + 'T'); }) };
  if (live.rvd) o.rvd = { items: (live.rvd.items || []).map(p => {
    const g = /-W$/.test(p.did || '') || p.g === 'Frauen' ? 'W' : /-M$/.test(p.did || '') || p.g === 'Männer' ? 'M' : '';
    if (!g || !(allow.has(g + 'S') || allow.has(g + 'T'))) return null;
    if (p.did && !evIds.has(p.did)) return null;
    const sub = (p.sub || []).filter(s => { const a = areasTxt(s.disc); return a ? ok(allow, g, a) : true; });
    return { ...p, url: '', sub: sub.map(s => ({ ...s, who: '' })) };
  }).filter(Boolean) };
  if (live.fis) o.fis = Object.fromEntries(Object.entries(live.fis).filter(([, r]) => r && evIds.has(r.did) && ok(allow, r.g || (r.did || '').slice(-1), areas(r.disc))));
  return o;
}
function filterSec(sec, segs) {
  const allow = new Set(segs), keepR = r => ok(allow, r.g, areas(r.disc));
  return { races: (sec.races || []).filter(keepR), ts: (sec.ts || []).filter(keepR), at: sec.at };
}
// ── Dateien, auf die ein Bereich verweist ──
function assetsOf(core, live) {
  const files = {}, mon = {};
  const add = f => { if (fs.existsSync(P(f))) files[f] = 1; };
  const walk = v => {
    if (typeof v === 'string') {
      let m = /^mon\/(\d+):(\d+)$/.exec(v);
      if (m) { (mon[m[1]] = mon[m[1]] || new Set()).add(m[2]); return; }
      if (/^[\w\-./]+\.pdf$/i.test(v)) add(v.replace(/\.pdf$/i, '.enc'));
      else if (/^[\w\-./]+\.webp$/i.test(v)) add('img/' + v.replace(/\.webp$/i, '.enc'));
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(core.seed); walk(core.speed);
  for (const p of (live.rvd || {}).items || []) for (const s of p.sub || []) for (const f of s.files || []) if (f.ok && f.id) add('monasset/' + f.id + '.enc');
  for (const d of Object.keys(mon)) if (!fs.existsSync(P('mon/' + d + '.enc'))) delete mon[d];
  return { files: Object.keys(files), mon };
}

// ── Wer hatte welche Schlüssel? Verlorene Bereiche bekommen einen neuen Schlüssel ──
{
  const who = {}, hid = u => fp(Buffer.from('who:' + u.email));
  for (const u of users) who[hid(u)] = u.admin ? ['master'] : ['combo:' + u.segs.join('-'), ...u.segs.map(x => 'seg:' + x)];
  const prev = state.who || {}, nPrev = Object.keys(prev).length, lost = new Set();
  for (const [h, names] of Object.entries(prev)) for (const n of names) if (!(who[h] || []).includes(n)) lost.add(n);
  const rPrev = state.nRaw || nPrev;
  if (rPrev && nRaw < rPrev * 0.6) note('Login-Liste viel kürzer als vorher (' + nRaw + ' statt ' + rPrev + ') – Schlüssel bleiben gleich, bitte prüfen');
  else {
    const turn0 = [...lost].filter(n => n !== 'master');
    // Bereich gewechselt → auch jede Kombination mit diesem Bereich, damit gespeicherte alte Schlüssel ganz ungültig werden (sonst fehlen nur Bilder)
    const combosNow = new Set(users.filter(u => !u.admin).map(u => 'combo:' + u.segs.join('-')));
    for (const n of turn0) if (n.startsWith('seg:')) for (const c of combosNow) if (c.slice(6).split('-').includes(n.slice(4))) lost.add(c);
    const turn = [...lost].filter(n => n !== 'master');
    for (const n of turn) state.ep[n] = (state.ep[n] || 0) + 1;
    if (turn.length) note('Neue Schlüssel für ' + turn.join(', ') + ' (jemand hat diesen Bereich verloren); Betroffene melden sich einmal neu an');
    if (lost.has('master')) console.log('::warning title=Zugriffe::Ein Admin ist nicht mehr in der Liste. Der Hauptschlüssel (RVD_PASS) bleibt gleich – zum Sperren RVD_PASS wechseln.');
    state.who = who; state.nRaw = nRaw;
  }
}
// ── Schreiben: nur wenn sich der Inhalt geändert hat ──
const keepFiles = new Set(); let nW = 0;
function put(rel, key, plain, kn) {
  keepFiles.add(rel); const f = fp(Buffer.concat([Buffer.from(rel + epTag(kn)), plain]));
  if (state.f[rel] === f && fs.existsSync(P(rel))) return;
  fs.mkdirSync(path.dirname(P(rel)), { recursive: true }); fs.writeFileSync(P(rel), enc(key, plain)); state.f[rel] = f; nW++;
}
const readEnc = rel => fs.existsSync(P(rel)) ? dec(K, fs.readFileSync(P(rel))) : null;

const coreB = readEnc('data/core.enc'); if (!coreB) { console.log('Zugriffe: data/core.enc fehlt'); process.exit(1); }
const core = JSON.parse(coreB.toString());
const live = JSON.parse((readEnc('data/live.enc') || Buffer.from('{}')).toString());
const sec = JSON.parse((readEnc('data/fissec.enc') || Buffer.from('{"races":[],"ts":[]}')).toString());

// Einzelbereiche: Dateien (Bilder, PDFs, monday-Grafiken) mit dem Bereichsschlüssel
const segAssets = {};
const monCache = {};
for (const s of SEGS) {
  const c = filterCore(JSON.parse(coreB.toString()), [s]), l = filterLive(live, [s], new Set(Object.keys(c.seed.events)));
  const a = assetsOf(c, l), key = subKey('seg:' + s); segAssets[s] = a;
  for (const f of a.files) {
    const src = fs.readFileSync(P(f)), rel = 'seg/' + s + '/' + f;
    const sf = fp(Buffer.concat([Buffer.from(rel + epTag('seg:' + s)), src]));
    keepFiles.add(rel);
    if (state.f[rel] === sf && fs.existsSync(P(rel))) continue;
    put(rel, key, dec(K, src), 'seg:' + s); state.f[rel] = sf;
  }
  for (const [d, keys] of Object.entries(a.mon)) {
    const all = monCache[d] || (monCache[d] = JSON.parse(dec(K, fs.readFileSync(P('mon/' + d + '.enc'))).toString()));
    const sub = {}; for (const k of keys) if (all[k]) sub[k] = all[k];
    put('seg/' + s + '/mon/' + d + '.enc', key, Buffer.from(JSON.stringify(sub)), 'seg:' + s);
  }
}
// Kombinationen, wie sie in der Login-Liste vorkommen (z. B. «MS» oder «MS-MT»): Kerndaten, monday, Sektordaten
const combos = new Set(users.filter(u => !u.admin).map(u => u.segs.join('-')));
for (const cb of combos) {
  const segs = cb.split('-'), key = subKey('combo:' + cb);
  const c = filterCore(JSON.parse(coreB.toString()), segs);
  const evIds = new Set(Object.keys(c.seed.events));
  const amap = {};
  for (const s of segs) { for (const f of segAssets[s].files) (amap[f] = amap[f] || []).push(s); for (const d of Object.keys(segAssets[s].mon)) (amap['mon/' + d + '.enc'] = amap['mon/' + d + '.enc'] || []).push(s); }
  c.assets = amap;
  put('data/seg/' + cb + '.gz.enc', key, zlib.gzipSync(Buffer.from(JSON.stringify(c)), { level: 9 }), 'combo:' + cb);
  put('data/seg/' + cb + '-live.enc', key, Buffer.from(JSON.stringify(filterLive(live, segs, evIds))), 'combo:' + cb);
  put('data/seg/' + cb + '-sec.enc', key, Buffer.from(JSON.stringify(filterSec(sec, segs))), 'combo:' + cb);
}
keepFiles.add('data/people.enc');   // wird unten geschrieben; Prüfsumme nicht vorher löschen (sonst jedes Mal neu)
// Alte Dateien entfernen (Bereich oder Kombination nicht mehr gebraucht)
const walkDir = d => fs.existsSync(P(d)) ? fs.readdirSync(P(d), { withFileTypes: true }).flatMap(e => e.isDirectory() ? walkDir(d + '/' + e.name) : [d + '/' + e.name]) : [];
let nDel = 0;
for (const f of [...walkDir('seg'), ...walkDir('data/seg')]) if (f !== 'data/seg/state.json' && !keepFiles.has(f)) { fs.unlinkSync(P(f)); delete state.f[f]; nDel++; }
for (const f of Object.keys(state.f)) if (!keepFiles.has(f)) delete state.f[f];

// ── Personenliste für Admins (Tool: «Ansicht als» nach Person). Nur Name, Rolle, Bereiche; ohne Mail und Passwort.
//    Mit dem Hauptschlüssel verschlüsselt: nur Admins können sie lesen (Vonsie, 16.10.2026).
{
  const byMail = new Map(all.map(u => [u.email, u]));
  const ppl = rows.map(normRow).filter(u => u.email && u.name && !outOfScope(u)).map(u => {
    const z = byMail.get(u.email), a = z || accessOf(u), o = { n: u.name, a: a.admin ? 1 : 0, s: a.segs, r: u.role || '', g: u.groups.slice(0, 6) };
    o.v = z ? z.act : 'aus'; if (z && z.mid) o.m = String(z.mid); if (z && z.mgr) o.k = 1; if (z && z.gs) { o.gs = z.gs; if (z.ob && z.ob.length) o.b = z.ob; }
    if (!u.pw) o.x = 'kein Passwort';
    else if (!a.admin && !a.segs.length) o.x = 'keine passende Gruppe';
    return o;
  }).sort((x, y) => x.n.localeCompare(y.n, 'de'));
  put('data/people.enc', K, Buffer.from(JSON.stringify({ p: ppl })));
}

// ── Schlüsselpaar für die Offline-Datei (Vonsie, 27.10.2026): öffentlicher Teil zum Verschlüsseln beim Bauen (ohne Passwort),
//    privater Teil mit dem Hauptschlüssel verschlüsselt. Öffnen kann die Offline-Datei nur, wer sich als Admin anmeldet.
{
  const OF = P('data/offline.json'); let ok = false;
  try { const o = JSON.parse(fs.readFileSync(OF, 'utf8')); crypto.createPrivateKey({ key: dec(K, Buffer.from(o.priv, 'base64')), format: 'der', type: 'pkcs8' }); ok = true; } catch (e) {}
  if (!ok) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 3072 });
    fs.writeFileSync(OF, JSON.stringify({ v: 1, pub: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), priv: enc(K, privateKey.export({ type: 'pkcs8', format: 'der' })).toString('base64') }));
    nW++; note('Neues Schlüsselpaar für die Offline-Datei');
  }
}
// ── Schlüsselbund: pro Person mit ihrem Passwort verschlüsselt ──
const KR = P('data/keyring.json');
// Härtung 15.12.2026 (v2): Kennung = PBKDF2 der E-Mail mit Salz (keine Liste per einfachem Hash prüfbar),
// Personenschlüssel mit 600'000 Iterationen. Beim Wechsel von v1 werden alle Einträge neu verpackt.
const KRV = 2, KRITER = 600000, IDITER = 100000;
let kr = { v: 1, iter: 210000, u: {} }; try { kr = JSON.parse(fs.readFileSync(KR, 'utf8')); } catch (e) {}
const krUp = kr.v !== KRV || kr.iter !== KRITER || !kr.idS || kr.idIter !== IDITER;
const idS = krUp ? crypto.randomBytes(16).toString('base64') : kr.idS;
const idOf = mail => crypto.pbkdf2Sync(mail, Buffer.from(idS, 'base64'), IDITER, 32, 'sha256').toString('hex');
const nu = {};
for (const u of users) {
  const id = idOf(u.email);
  const combo = u.admin ? '' : u.segs.join('-');
  const payload = { n: u.name, a: u.admin ? 1 : 0, c: combo, s: u.segs, k: {} };
  if (u.admin) payload.m = K.toString('base64');
  else { payload.k['c:' + combo] = subKey('combo:' + combo).toString('base64'); for (const s of u.segs) payload.k[s] = subKey('seg:' + s).toString('base64'); }
  const pj = JSON.stringify(payload), f = fp(Buffer.from(u.email + '\n' + u.pw + '\n' + pj));
  if (!krUp && kr.u[id] && kr.u[id].f === f) { nu[id] = kr.u[id]; continue; }
  const salt = crypto.randomBytes(16), wk = crypto.pbkdf2Sync(u.pw, salt, KRITER, 32, 'sha256');
  nu[id] = { s: salt.toString('base64'), w: enc(wk, Buffer.from(pj)).toString('base64'), f };
}
const krNew = JSON.stringify({ v: KRV, iter: KRITER, idS, idIter: IDITER, u: nu });
if (krUp) note('Schlüsselbund auf v2 umgestellt (Kennung mit Salz, ' + KRITER + ' Iterationen)');
if (!fs.existsSync(KR) || fs.readFileSync(KR, 'utf8') !== krNew) { fs.writeFileSync(KR, krNew); nW++; }
fs.mkdirSync(path.dirname(STATE), { recursive: true }); fs.writeFileSync(STATE, JSON.stringify(state));
const cnt = { admin: users.filter(u => u.admin).length };
for (const u of users) if (!u.admin) cnt[u.segs.join('-')] = (cnt[u.segs.join('-')] || 0) + 1;
note(users.length + ' aktive Logins von ' + nRaw + ' (' + Object.entries(cnt).map(([k, v]) => k + ' ' + v).join(', ') + ') · ' + nW + ' Dateien neu, ' + nDel + ' entfernt');
