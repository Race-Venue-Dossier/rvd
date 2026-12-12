#!/usr/bin/env python3
"""Gegenhang-Fotos verkleinern: ghtmp/<id>.<ext> → ghtmp/<id>.jpg (längste Seite höchstens 1600 px, JPEG).
Liste aus ghtmp/todo.json (gh.mjs prep). Schlägt ein Bild fehl, bleibt das Original (gh.mjs store nimmt es dann)."""
import json, os, sys
import fitz

D = sys.argv[1] if len(sys.argv) > 1 else 'ghtmp'
MAXPX, Q = 1600, 78
for t in json.load(open(os.path.join(D, 'todo.json'))):
    if not t.get('img'):
        continue
    src = os.path.join(D, '%s.%s' % (t['id'], t['ext'])); out = os.path.join(D, '%s.jpg' % t['id'])
    try:
        pix = fitz.Pixmap(src)
        if pix.alpha:
            pix = fitz.Pixmap(pix, 0)
        if pix.colorspace is None or pix.colorspace.n != 3:
            pix = fitz.Pixmap(fitz.csRGB, pix)
        m = max(pix.width, pix.height)
        if m > MAXPX:
            f = MAXPX / m
            pix = fitz.Pixmap(pix, int(pix.width * f), int(pix.height * f))
        elif t['ext'] in ('jpg', 'jpeg') and os.path.getsize(src) < 500000:
            continue  # kleines JPEG: unverändert lassen
        tmp = out + '.tmp'
        pix.save(tmp, output='jpeg', jpg_quality=Q)
        os.replace(tmp, out)
    except Exception as e:
        print('gh_img: nicht verkleinert', t['id'], str(e)[:80])
