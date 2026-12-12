#!/usr/bin/env python3
"""Gegenhang-Fotos verkleinern: ghtmp/<id>.<ext> → ghtmp/<id>.jpg (längste Seite höchstens 1600 px, JPEG).
Liste aus ghtmp/todo.json (gh.mjs prep). Schlägt ein Bild fehl, bleibt das Original (gh.mjs store nimmt es dann).
Mit Pillow werden Handyfotos richtig gedreht (EXIF) und HEIC gelesen; ohne Pillow rechnet PyMuPDF wie bisher."""
import json, os, sys

D = sys.argv[1] if len(sys.argv) > 1 else 'ghtmp'
MAXPX, Q = 1600, 78
try:
    from PIL import Image, ImageOps
    try:
        from pillow_heif import register_heif_opener
        register_heif_opener()
    except Exception:
        pass
except Exception:
    Image = None


def with_pil(src, out, ext):
    im = Image.open(src)
    turned = (im.getexif() or {}).get(0x0112, 1) not in (1, None)
    if not turned and ext in ('jpg', 'jpeg') and max(im.size) <= MAXPX and os.path.getsize(src) < 500000:
        return  # kleines JPEG: unverändert lassen
    im = ImageOps.exif_transpose(im)
    if im.mode in ('RGBA', 'LA', 'P'):
        im = im.convert('RGBA')
        bg = Image.new('RGB', im.size, (255, 255, 255))
        bg.paste(im, mask=im.split()[-1])
        im = bg
    else:
        im = im.convert('RGB')
    im.thumbnail((MAXPX, MAXPX), Image.LANCZOS)
    tmp = out + '.tmp'
    im.save(tmp, 'JPEG', quality=Q, optimize=True)
    os.replace(tmp, out)


def with_fitz(src, out, ext):
    import fitz
    pix = fitz.Pixmap(src)
    if pix.alpha:
        pix = fitz.Pixmap(pix, 0)
    if pix.colorspace is None or pix.colorspace.n != 3:
        pix = fitz.Pixmap(fitz.csRGB, pix)
    m = max(pix.width, pix.height)
    if m > MAXPX:
        f = MAXPX / m
        pix = fitz.Pixmap(pix, int(pix.width * f), int(pix.height * f))
    elif ext in ('jpg', 'jpeg') and os.path.getsize(src) < 500000:
        return
    tmp = out + '.tmp'
    pix.save(tmp, output='jpeg', jpg_quality=Q)
    os.replace(tmp, out)


for t in json.load(open(os.path.join(D, 'todo.json'))):
    if not t.get('img'):
        continue
    src = os.path.join(D, '%s.%s' % (t['id'], t['ext'])); out = os.path.join(D, '%s.jpg' % t['id'])
    done = False
    for fn in ([with_pil] if Image else []) + [with_fitz]:
        try:
            fn(src, out, t['ext']); done = True; break
        except Exception as e:
            err = str(e)[:80]
    if not done:
        print('gh_img: nicht verkleinert', t['id'], err)
