// Kurssetzungen der Saison 2025/26 (Kerndaten core.enc) einmalig neu aus den PDF lesen (22.12.2026).
// Grund: Der frühere Leser nahm die Zahlen der Reihe nach; bei leerer Zelle rutschten Winkel/Versatz/Gefälle auf das falsche Tor.
//   node scripts/ks_core.mjs prep   → kspdf/core.json, kspdf/core/<name>.pdf (nur wenn seed.meta.ksv < KCV)
//   python3 scripts/ks_pdf.py       → kspdf/core_out.json (nur Tortabellen)
//   node scripts/ks_core.mjs store  → core.enc/core.gz.enc: nur Distanz, Versatz, Gefälle, Winkel und Ziel; passt etwas nicht, bleibt der Lauf wie er ist
import fs from 'node:fs';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';
export const KCV = 1;
export const items = seed => Object.values(seed.events || {}).flatMap(e => (e.items || []).filter(i => i.k === 'ks' && i.gates && /^kurs\/[\w\-.]+\.pdf$/.test(i.doc || '')));
const name = i => i.doc.slice(5, -4);
export function patch(seed, out, tech) {
  const bad = []; let nRun = 0, nGate = 0, nTech = 0;
  // Kopie der Tore in der Gate-to-Gate-Auswertung (speed.tech.runs): Lage im Kurs vor der Korrektur merken («ab Tor n» = Versatz)
  const cp = [];
  for (const e of Object.values(seed.events || {})) for (const it of e.items || []) {
    if (it.k !== 'ks' || !it.gates) continue;
    for (const t of (tech || {}).runs || []) {
      if (!t.gates || t.id !== [e.g, it.disc, it.run, it.d].join('|')) continue;
      const off = it.gates.length - t.gates.length;
      if (off >= 0 && t.gates.every((g, i) => JSON.stringify(g) === JSON.stringify(it.gates[off + i].slice(0, 5)))) cp.push({ t, it, off });
      else bad.push('Gate-to-Gate ' + t.id + ': Tore passen nicht');
    }
  }
  for (const it of items(seed)) {
    const o = out[name(it)];
    if (!o || o.err || !o.T) { bad.push(name(it) + ': ' + ((o || {}).err || 'nicht gelesen')); continue; }
    const G = it.gates, T = o.T, d = G.length - T.length;
    const same = i => G[i][0] === o.ty[i] && Math.abs(G[i][1] - T[i][0]) < 0.02;
    if (!(d === 0 || (d === 1 && !it.fin && o.fin && Math.abs(G[G.length - 1][1] - o.fin[0]) < 0.02)) || !T.every((_, i) => same(i))) { bad.push(name(it) + ': Tore passen nicht'); continue; }
    const before = JSON.stringify([it.gates, it.fin]);
    if (d === 1) { const z = G.pop(); it.fin = [o.fin[0], o.fin[1], z[5], z[6]]; }   // letzte Zeile war die Ziellinie
    T.forEach((v, i) => { const n = JSON.stringify(G[i].slice(1, 5)); G[i].splice(1, 4, ...v); if (JSON.stringify(G[i].slice(1, 5)) !== n) nGate++; });
    if (JSON.stringify([it.gates, it.fin]) !== before) nRun++;
  }
  for (const { t, it, off } of cp) {
    const n = t.gates.map((g, i) => it.gates[off + i] ? it.gates[off + i].slice(0, 5) : g);
    if (JSON.stringify(n) !== JSON.stringify(t.gates)) { t.gates = n; nTech++; }
  }
  return { nRun, nGate, nTech, bad };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const PASS = process.env.RVD_PASS, MODE = process.argv[2] || 'prep', note = t => console.log((process.env.GITHUB_ACTIONS ? '::notice title=Kurssetzungen 2025/26::' : '') + t);
  if (!PASS || !fs.existsSync('data/core.enc')) { console.log('ks_core: nichts zu tun'); process.exit(0); }
  if (MODE === 'store' && !fs.existsSync('kspdf/core_out.json')) process.exit(0);
  const kj = JSON.parse(fs.readFileSync('key.json', 'utf8')), K = crypto.pbkdf2Sync(PASS, Buffer.from(kj.salt, 'base64'), kj.iter, 32, 'sha256');
  const enc = b => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', K, iv); return Buffer.concat([iv, c.update(b), c.final(), c.getAuthTag()]); };
  const dec = b => { const d = crypto.createDecipheriv('aes-256-gcm', K, b.subarray(0, 12)); d.setAuthTag(b.subarray(b.length - 16)); return Buffer.concat([d.update(b.subarray(12, b.length - 16)), d.final()]); };
  const core = JSON.parse(dec(fs.readFileSync('data/core.enc')).toString()), meta = core.seed.meta = core.seed.meta || {};
  if ((meta.ksv || 0) >= KCV) { console.log('ks_core: Kerndaten aktuell'); process.exit(0); }
  if (MODE === 'prep') {
    fs.mkdirSync('kspdf/core', { recursive: true });
    const L = [...new Set(items(core.seed).map(name))].filter(n => fs.existsSync('kurs/' + n + '.enc'));
    for (const n of L) fs.writeFileSync('kspdf/core/' + n + '.pdf', dec(fs.readFileSync('kurs/' + n + '.enc')));
    fs.writeFileSync('kspdf/core.json', JSON.stringify(L)); console.log('ks_core: ' + L.length + ' PDF neu zu lesen');
  } else {
    const r = patch(core.seed, JSON.parse(fs.readFileSync('kspdf/core_out.json', 'utf8')), (core.speed || {}).tech);
    if (r.bad.length > 5) { note('Nichts geändert, zu viele Abweichungen: ' + r.bad.slice(0, 5).join('; ')); process.exit(0); }
    meta.ksv = KCV;
    const b = Buffer.from(JSON.stringify(core)), e1 = enc(b), e2 = enc(zlib.gzipSync(b, { level: 9 }));
    if (!dec(e1).equals(b) || !zlib.gunzipSync(dec(e2)).equals(b)) throw new Error('Kontrolle der Kerndaten fehlgeschlagen');
    fs.writeFileSync('data/core.enc', e1); fs.writeFileSync('data/core.gz.enc', e2);
    note(r.nRun + ' Läufe korrigiert (' + r.nGate + ' Tore), ' + r.nTech + ' in der Gate-to-Gate-Auswertung' + (r.bad.length ? ' · unverändert: ' + r.bad.join('; ') : ''));
  }
}
