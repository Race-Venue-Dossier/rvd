#!/usr/bin/env python3
"""Kurssetzungs-PDFs (Gate-to-Gate-Format, dazu der Kurssetzung-Export, siehe parse2) aus monday auswerten: Tore mit Distanz, Versatz, Gefälle, Winkel und Lage im Plan.

Eingabe:  kspdf/todo.json  [{id, d, disc}]  und  kspdf/<id>.pdf   (von scripts/ks.mjs vorbereitet)
Ausgabe:  kspdf/out.json   {id: {gates:[[typ, distanz, versatz, gefälle, winkel, x, y, farbe], ...], fin:[distanz, gefälle, x, y]} | {err:"…"}}
Typ: 0 offen, 1 Banane (Delayed), 2 Hairpin, 3 Flush. x/y in Metern, Start bei 0/0, y talwärts.
Der Plan steht je nach Länge auf Seite 2 (Speed) oder 3 (Technik); genommen wird die erste Seite, deren Tor-Marker zur Tabelle passen.
"""
import json, math, os, re, sys
import pymupdf

H = 'kspdf'
TY = {'Open': 0, 'Delayed': 1, 'Hairpin': 2, 'V.Comb': 3}
RED, BLUE, GREEN = (0.89, 0.29, 0.2), (0.19, 0.51, 0.74), (0.45, 0.77, 0.46)
num = lambda s: float(s.replace('−', '-'))
isnum = lambda s: re.fullmatch(r'[−-]?\d+(\.\d+)?', s) is not None


def wlines(page):
    """Wörter (mit Position) zu Zeilen gruppieren (gleiche Höhe ±4 pt)."""
    ws = sorted(page.get_text('words'), key=lambda w: ((w[1] + w[3]) / 2, w[0]))
    out, cur, cy = [], [], None
    for w in ws:
        y = (w[1] + w[3]) / 2
        if cy is not None and abs(y - cy) > 4:
            out.append(sorted(cur)); cur = []
        cur.append(w); cy = y if not cur[:-1] else cy
    if cur: out.append(sorted(cur))
    return out


def lines(page):
    return [[w[4] for w in l] for l in wlines(page)]


def bounds(row):
    """Linke Grenzen der Spalten Distanz/Offset/Gefälle/Winkel/Rest aus der Kopfzeile, oder None."""
    hx = {}
    for w in row: hx.setdefault(w[4], w[0])
    if not all(k in hx for k in ('Type', 'Distance', 'Offset', 'Pitch', 'Angle')): return None
    mid = lambda a, b: (hx[a] + hx[b]) / 2
    return [mid('Type', 'Distance'), mid('Distance', 'Offset'), mid('Offset', 'Pitch'), mid('Pitch', 'Angle'), hx['Width'] - 12 if 'Width' in hx else 1e9]


def table(doc):
    """Tortabelle: [(Nr, Typ, [Distanz, Versatz, Gefälle, Winkel])], Ziel [Distanz, Gefälle].
    Werte nach Spaltenposition, leere Zellen bleiben None. Vorher der Reihe nach gelesen: bei leerer Zelle rutschten
    Winkel/Versatz/Gefälle auf das falsche Tor (22.12.2026)."""
    rows, fin, bd = {}, None, None
    for page in doc:
        for l in wlines(page):
            bd = bounds(l) or bd
            r = [w[4] for w in l]
            if len(r) > 1 and r[0] == 'Finish': l = [l[0]] + l; r = ['0'] + r   # Ziel-Zeile ohne Nummer (Courchevel 22.12.2026)
            if len(r) < 3 or not re.fullmatch(r'\d+\*?', r[0]) or not (r[1] in TY or r[1] in ('Finish', 'Start')): continue   # «7*» = markiertes Tor (Sölden 24.10.2026)
            if bd:
                v = [None] * 4
                for w in l[2:]:
                    if not isnum(w[4]): continue
                    c = sum(w[0] >= b for b in bd) - 1
                    if 0 <= c < 4 and v[c] is None: v[c] = num(w[4])
            else:
                v = ([num(x) for x in r[2:] if isnum(x)] + [None] * 4)[:4]
                if r[1] == 'Finish': v = [v[0], None, [x for x in v if x is not None][-1], None]
            if v[0] is None: continue
            if r[1] in ('Finish', 'Start'):        # «Start» als letzte Zeile = Ziellinie (Gurgl 23.11.2025)
                if fin is None and rows: fin = [v[0], v[2]]
            elif fin is None or int(r[0].rstrip('*')) <= max(rows): rows.setdefault(int(r[0].rstrip('*')), (TY[r[1]], v))
    T = [(n,) + rows[n] for n in sorted(rows)]
    if T and fin is None and T[-1][2][1] is None and T[-1][2][3] is None: fin = [T[-1][2][0], T[-1][2][2]]; T.pop()   # Ziel als letztes offenes Tor beschriftet
    for i, (n, t, v) in enumerate(T):              # fehlendes Gefälle: Mittel der Nachbartore
        if v[2] is None:
            nb = [T[k][2][2] for k in (i - 1, i + 1) if 0 <= k < len(T) and T[k][2][2] is not None]
            v[2] = float(round(sum(nb) / len(nb))) if nb else 0.0
    return T, fin


def fit(pairs):
    n = len(pairs); sx = sum(p for p, _ in pairs); sy = sum(v for _, v in pairs)
    sxx = sum(p * p for p, _ in pairs); sxy = sum(p * v for p, v in pairs)
    a = (n * sxy - sx * sy) / (n * sxx - sx * sx); return a, (sy - a * sx) / n


def plan(page):
    """Marker (rot/blau) und Start/Ziel (grün) in Metern, über die Achsenbeschriftung kalibriert."""
    nums = [w for w in page.get_text('words') if re.fullmatch(r'[−-]?\d+', w[4])]
    if len(nums) < 6: return None
    bottom = max(w[3] for w in nums); xt = [w for w in nums if abs(w[3] - bottom) < 3]
    rest = [w for w in nums if w not in xt]
    if len(xt) < 2 or not rest: return None
    lx = min(w[0] for w in rest)
    yt = [w for w in rest if w[0] < lx + 60 and (abs(num(w[4])) >= 100 or w[4] == '0')]
    if len(yt) < 2: return None
    ax, bx = fit([((w[0] + w[2]) / 2, num(w[4])) for w in xt]); ay, by = fit([((w[1] + w[3]) / 2, num(w[4])) for w in yt])
    mk, se = [], []
    for d in page.get_drawings():
        col = tuple(round(x, 2) for x in (d.get('fill') or ()))
        if d['type'] not in ('f', 'fs'): continue
        r = d['rect']; c = (ax * (r.x0 + r.x1) / 2 + bx, ay * (r.y0 + r.y1) / 2 + by)
        if len(d['items']) == 16 and col in (RED, BLUE): mk.append(c + (1 if col == RED else 0,))
        elif col == GREEN and len(d['items']) >= 4: se.append(c)
    return mk, se


"""Zweites Format (Kurssetzung-Export mit jsPDF, ab Beaver Creek 08.12.2026): eine Seite, Tabelle
Tor | Distanz | Offset | Winkel | Gefälle | ∆ Gefälle ohne Tortyp; Distanz und Gefälle gelten bis zum NÄCHSTEN Tor,
Offset und Winkel (räumlicher Winkel inkl. Gefällewechsel, ohne Vorzeichen) beim Tor selbst. Der Plan ist ein Satellitenbild
mit eingebrannten Markern, eingefärbt nach Winkel (Legende «Drehwinkel», grau = kein Wert). Lage: Tor 1 und 2 über die Farbe
suchen, dann Tor für Tor aus Distanz und Winkel vorhersagen, die Richtung (links/rechts) entscheidet die Markerfarbe."""
DASH = ('–', '-', '—')


def table2(page):
    L = lines(page); hd = None
    for r in L:
        if 'Distanz' in r and 'Offset' in r and 'Winkel' in r and 'Gefälle' in r:
            hd = [w for w in r if w in ('Distanz', 'Offset', 'Winkel', 'Gefälle')]; break
    if not hd: return None
    col = {}
    for i, k in enumerate(hd): col.setdefault(k, i)   # «∆ Gefälle» zählt nicht
    rows = {}
    for r in L:
        if len(r) < 5 or not re.fullmatch(r'\d+', r[0]) or not all(isnum(x) or x in DASH for x in r[1:]): continue
        rows.setdefault(int(r[0]), [num(x) if isnum(x) else None for x in r[1:]])
    n = sorted(rows)
    if len(n) < 5 or n != list(range(1, len(n) + 1)): return None
    return [{k: (rows[i][j] if j < len(rows[i]) else None) for k, j in col.items()} for i in n]


def ramp(page):
    """Legende «Drehwinkel»: Farben links→rechts, Wert links/rechts, Farbe «kein Wert»."""
    ws = page.get_text('words'); lab = [w for w in ws if w[4] == 'Drehwinkel']
    if not lab: return None
    y0 = lab[0][3]; dr = page.get_drawings()
    cols = [d['fill'] for d in sorted((d for d in dr if d['type'] == 'f' and d.get('fill') and len(d['items']) == 1 and d['items'][0][0] == 're'
            and 0 < d['rect'].y0 - y0 < 20 and d['rect'].width < 6), key=lambda d: d['rect'].x0)]
    vals = sorted([w for w in ws if isnum(w[4]) and 0 < w[1] - y0 < 30], key=lambda w: w[0])
    grey = [d['fill'] for d in dr if d['type'] == 'f' and d.get('fill') and d['items'][0][0] == 'c' and abs(d['rect'].y0 - y0) < 25]
    if len(cols) < 10 or len(vals) < 2: return None
    return cols, num(vals[0][4]), num(vals[-1][4]), (grey[0] if grey else (0.6, 0.65, 0.68))


def plan2(page, T, sc=6):
    """Torlage in Pixeln (Liste über alle Tore) und Massstab px/m, oder None."""
    rg = ramp(page); ims = [r for im in page.get_images() for r in page.get_image_rects(im[0])]
    if not rg or not ims: return None
    cols, a0, a1, grey = rg
    pix = page.get_pixmap(matrix=pymupdf.Matrix(sc, sc), clip=max(ims, key=lambda r: r.width * r.height), alpha=False)
    W, H, n, S = pix.width, pix.height, pix.n, pix.samples
    def px(x, y):
        x = int(x); y = int(y)
        if x < 0 or y < 0 or x >= W or y >= H: return None
        o = (y * W + x) * n; return (S[o] / 255, S[o + 1] / 255, S[o + 2] / 255)
    R = 1.25 * sc   # Markerradius in Pixel
    pts = [(0, 0)] + [(R * 0.45 * math.cos(k * math.pi / 3), R * 0.45 * math.sin(k * math.pi / 3)) for k in range(6)]
    ring = [((R + 0.15 * sc) * math.cos(k * math.pi / 6), (R + 0.15 * sc) * math.sin(k * math.pi / 6)) for k in range(12)]
    def score(x, y, E):   # klein = Markerfarbe innen, heller Rand
        s = w = 0
        for dx, dy in pts:
            c = px(x + dx, y + dy)
            if c is None: return 9
            s += math.dist(c, E)
        for dx, dy in ring:
            c = px(x + dx, y + dy)
            if c is None: return 9
            w += 1 - min(c)
        return s / len(pts) + 0.3 * w / len(ring)
    def near(x, y, E, win):
        """Marker der Farbe E nahe (x, y): Schwerpunkt des nächsten Farbflecks, sonst bester Punkt im Fenster."""
        r = win + int(R); hit = set()
        for dy in range(-r, r + 1):
            for dx in range(-r, r + 1):
                c = px(x + dx, y + dy)
                if c is not None and math.dist(c, E) < 0.07: hit.add((x + dx, y + dy))
        if hit:
            st = [min(hit, key=lambda q: math.dist(q, (x, y)))]
            if math.dist(st[0], (x, y)) <= win + R * 0.5:
                blob = set(st); hit -= blob
                while st:
                    a, b = st.pop()
                    for q in ((a + 1, b), (a - 1, b), (a, b + 1), (a, b - 1)):
                        if q in hit: hit.discard(q); blob.add(q); st.append(q)
                if len(blob) > 0.4 * math.pi * R * R:
                    cx = sum(q[0] for q in blob) / len(blob); cy = sum(q[1] for q in blob) / len(blob)
                    return (score(cx, cy, E) * 0.5, cx, cy)
        b = (9, x, y)
        for dy in range(-win, win + 1):
            for dx in range(-win, win + 1):
                s = score(x + dx, y + dy, E) + 0.006 * math.hypot(dx, dy)
                if s < b[0]: b = (s, x + dx, y + dy)
        return b
    N = len(T)
    hd = [None if T[i]['Distanz'] is None else T[i]['Distanz'] * math.cos(math.atan((T[i]['Gefälle'] or 0) / 100)) for i in range(N)]
    if any(v is None for v in hd[:-1]): return None
    E = [grey if T[i]['Winkel'] is None else cols[round(min(1, max(0, (T[i]['Winkel'] - a0) / ((a1 - a0) or 1))) * (len(cols) - 1))] for i in range(N)]
    seen = []   # Tor 1: Flecken in seiner Farbe
    for y in range(0, H, 2):
        for x in range(0, W, 2):
            if math.dist(px(x, y), E[0]) < 0.08 and not any(abs(x - a) < 2 * R and abs(y - b) < 2 * R for a, b in seen):
                s, bx, by = near(x, y, E[0], 3)
                if s < 0.15: seen.append((bx, by))
    best = None
    for g1 in seen:
        c2, tried = [], []   # Tor 2: Flecken in seiner Farbe, nächste zuerst (Massstab noch offen)
        for y in range(0, H, 2):
            for x in range(0, W, 2):
                if math.dist(px(x, y), E[1]) < 0.06 and math.dist((x, y), g1) > 3 * R: c2.append((x, y))
        for x, y in sorted(c2, key=lambda q: math.dist(q, g1)):
            if any(math.dist((x, y), t) < R for t in tried): continue
            tried.append((x, y))
            if len(tried) > 40: break
            s2, x2, y2 = near(x, y, E[1], 3)
            if s2 > 0.15: continue
            P, tot, sg = [g1, (x2, y2)], s2, [None, None]
            for i in range(1, N - 1):
                k = sum(math.dist(P[j], P[j + 1]) for j in range(i)) / sum(hd[:i])
                hdg = math.atan2(P[i][1] - P[i - 1][1], P[i][0] - P[i - 1][0])
                p1, p2 = math.atan((T[i - 1]['Gefälle'] or 0) / 100), math.atan((T[i]['Gefälle'] or 0) / 100)
                ch = (math.cos(math.radians(T[i]['Winkel'] or 0)) - math.sin(p1) * math.sin(p2)) / (math.cos(p1) * math.cos(p2))
                a = math.acos(max(-1, min(1, ch)))   # waagrechter Anteil des Winkels
                o = min(near(round(P[i][0] + k * hd[i] * math.cos(hdg + d * a)), round(P[i][1] + k * hd[i] * math.sin(hdg + d * a)), E[i + 1], 8) + (d,) for d in (1, -1))
                if o[0] > 0.25: break
                P.append((o[1], o[2])); tot += o[0]; sg.append(o[3])
            if len(P) == N and (best is None or tot < best[0]): best = (tot, P, k, sg + [None])
    return best and {'P': best[1], 'k': best[2], 'sg': best[3]}


def parse2(doc):
    for page in doc:
        T = table2(page)
        if not T: continue
        pl = plan2(page, T)
        if not pl: return {'err': 'Plan passt nicht zur Tabelle'}
        P, k = pl['P'], pl['k']
        # Meter, Tor 1 bei 0/0, gedreht: letztes Tor gerade talwärts (+y), nicht gespiegelt
        e = (P[-1][0] - P[0][0], P[-1][1] - P[0][1]); r = math.atan2(e[0], e[1])
        M = [(((q[0] - P[0][0]) * math.cos(r) - (q[1] - P[0][1]) * math.sin(r)) / k, ((q[0] - P[0][0]) * math.sin(r) + (q[1] - P[0][1]) * math.cos(r)) / k) for q in P]
        gates = []
        for i, t in enumerate(T):
            a = t['Winkel']
            if a is not None and 0 < i < len(T) - 1:   # Vorzeichen wie im Gate-to-Gate-Format: Drehsinn im Plan
                v1 = (M[i][0] - M[i - 1][0], M[i][1] - M[i - 1][1]); v2 = (M[i + 1][0] - M[i][0], M[i + 1][1] - M[i][1])
                a = a if v1[0] * v2[1] - v1[1] * v2[0] >= 0 else -a
            pv = T[i - 1] if i else {}
            r0 = lambda v: None if v is None else float(round(v))   # Gefälle und Winkel ganzzahlig wie im Gate-to-Gate-Format
            gates.append([0, pv.get('Distanz'), t['Offset'], r0(pv.get('Gefälle')), r0(a), round(M[i][0], 1), round(M[i][1], 1), (i + 1) % 2])
        err = max(abs(math.dist(M[i], M[i + 1]) - T[i]['Distanz'] * math.cos(math.atan((T[i]['Gefälle'] or 0) / 100))) for i in range(len(M) - 1))
        if err > 5: return {'err': 'Plan passt nicht zur Tabelle'}
        return {'gates': gates, 'fin': None}
    return None


def parse(path):
    doc = pymupdf.open(path); T, fin = table(doc)
    if len(T) < 5: return parse2(doc) or {'err': 'keine Tortabelle'}
    for pi in range(1, len(doc)):
        p = plan(doc[pi])
        if not p: continue
        mk, se = p
        if len(mk) < len(T) or len(mk) > len(T) + 2: continue   # 1–2 Marker zu viel (z. B. Legende) erlaubt, die Abstandsprüfung unten fängt Fehler (Sölden 25.10.2026)
        se.sort(key=lambda q: -q[1]); st = se[0] if se else (0.0, 0.0); fi = se[-1] if len(se) > 1 else None
        cur, free, order = st, list(mk), []
        for n, t, v in T:
            hd = v[0] * math.cos(math.atan(v[2] / 100))
            best = min(free, key=lambda m: abs(math.dist(cur, m[:2]) - hd) + 0.15 * math.dist(cur, m[:2]))
            order.append(best); free.remove(best); cur = best[:2]
        if fin and not fi and free:   # Ziel ohne grünen Marker (Sölden 25.10.2026): übriger Tor-Marker im richtigen Abstand
            hd = fin[0] * math.cos(math.atan((fin[1] or 0) / 100)); m = min(free, key=lambda m: abs(math.dist(cur, m[:2]) - hd))
            if abs(math.dist(cur, m[:2]) - hd) < 1: fi = m[:2]
        sx = 1 if pi == 1 else -1   # Seite 2: Ansicht Start oben; Seite 3: gespiegelt (wie data/kurs_xy.py)
        tt = lambda q: (round(sx * (q[0] - st[0]), 1), round(-(q[1] - st[1]), 1))
        gates = []
        for i, (n, t, v) in enumerate(T):
            x, y = tt(order[i]); gates.append([t, v[0], v[1], v[2], v[3], x, y, order[i][2]])
        P = [(0, 0)] + [(g[5], g[6]) for g in gates]
        err = max(abs(math.dist(P[i], P[i + 1]) - gates[i][1] * math.cos(math.atan(gates[i][3] / 100))) for i in range(len(gates)))
        if err > 5: continue
        f = None
        if fin:
            fx, fy = tt(fi) if fi else (None, None); f = [fin[0], fin[-1], fx, fy]
        return {'gates': gates, 'fin': f}
    return {'err': 'Plan passt nicht zur Tabelle'}


def main():
    todo = json.load(open(os.path.join(H, 'todo.json'))) if os.path.exists(os.path.join(H, 'todo.json')) else []
    out = {}
    for t in todo:
        p = os.path.join(H, str(t['id']) + '.pdf')
        try: out[str(t['id'])] = parse(p)
        except Exception as e: out[str(t['id'])] = {'err': str(e)[:120]}
        r = out[str(t['id'])]
        print('Kurssetzung', t.get('d', ''), t.get('disc', ''), t['id'], ':', (str(len(r['gates'])) + ' Tore') if 'gates' in r else r['err'])
    json.dump(out, open(os.path.join(H, 'out.json'), 'w'))
    # Saison 2025/26 (Kerndaten): nur die Tortabelle, einmalig neu gelesen (ks.mjs, KCV)
    cp = os.path.join(H, 'core.json'); co = {}
    for n in json.load(open(cp)) if os.path.exists(cp) else []:
        try: T, fin = table(pymupdf.open(os.path.join(H, 'core', n + '.pdf'))); co[n] = {'T': [v for _, _, v in T], 'ty': [t for _, t, _ in T], 'fin': fin}
        except Exception as e: co[n] = {'err': str(e)[:120]}
    if co: json.dump(co, open(os.path.join(H, 'core_out.json'), 'w')); print('Kerndaten:', len(co), 'Tortabellen gelesen')
    # Gate-to-Gate: Seite 1 als JPEG (ca. 1600 px breit) für die Vorschau auf der Seite
    pv = json.load(open(os.path.join(H, 'prev.json'))) if os.path.exists(os.path.join(H, 'prev.json')) else []
    for fid in pv:
        try:
            doc = pymupdf.open(os.path.join(H, str(fid) + '.pdf')); pg = doc[0]
            z = 1600 / pg.rect.width; pix = pg.get_pixmap(matrix=pymupdf.Matrix(z, z), alpha=False)
            pix.save(os.path.join(H, str(fid) + 'p1.jpg'), jpg_quality=82); print('Vorschau', fid, pix.width, 'x', pix.height)
        except Exception as e: print('Vorschau', fid, 'Fehler', str(e)[:100])


if __name__ == '__main__':
    if len(sys.argv) > 1:          # Test: Dateien direkt auswerten
        for p in sys.argv[1:]:
            r = parse(p); print(os.path.basename(p), (str(len(r['gates'])) + ' Tore') if 'gates' in r else r['err'])
    else:
        main()
