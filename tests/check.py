"""Contrôle indépendant (hors navigateur) des images exportées."""
import sys, os, numpy as np
from PIL import Image
Image.MAX_IMAGE_PIXELS = None
mode, d = sys.argv[1], sys.argv[2]; bad = 0
a = lambda n: np.asarray(Image.open(os.path.join(d, n)).convert('RGB')).astype(int)
def ok(c, m):
    global bad; bad += not c; print('ok' if c else 'ÉCHEC', m)
def z(im, x1, y1, x2, y2): h, w = im.shape[:2]; return im[int(h*y1):int(h*y2), int(w*x1):int(w*x2)]
LONGS = (b'SECRET', b'ZEBULON', b'FICTI', b'exemple.invalid', b'xmpmeta')  # recherchés partout
def segments(b):
    """Blocs du fichier, sauf les données d'image compressées (un mot de 3 lettres peut y apparaître par hasard)."""
    if b[:4] == b'\x89PNG':
        i = 8
        while i < len(b):
            n = int.from_bytes(b[i:i+4], 'big'); k = b[i+4:i+8].decode('latin1')
            if k != 'IDAT': yield k, b[i+8:i+8+n]
            i += 12 + n
        assert i == len(b), 'données après la fin du PNG'
    else:
        i = 2
        while b[i+1] != 0xDA:
            n = int.from_bytes(b[i+2:i+4], 'big'); yield f'{b[i+1]:02x}', b[i+4:i+2+n]; i += 2 + n
        assert b.rstrip(b'\0')[-2:] == b'\xff\xd9', 'données après la fin du JPEG'
def propre(n):
    b = open(os.path.join(d, n), 'rb').read(); seg = list(segments(b))
    pb = [s for s in LONGS if s in b or s.decode().encode('utf-16-be') in b]
    pb += [k for k, _ in seg if k not in ('IHDR', 'PLTE', 'tRNS', 'sRGB', 'pHYs', 'IEND', 'e0', 'e2', 'c0', 'c4', 'db', 'dd')]
    pb += [k for k, v in seg if k == 'e2' and not v.startswith(b'ICC_PROFILE')]
    if pb: print('   ', n, pb)
    return not pb
if mode == 'pdf':
    nu, m, s, sr = a('p1-nu.png'), a('p1-masque-seul.png'), a('p1.png'), a('p1-sans-rien.png')
    Z = (.085, .335, .745, .375)
    ok(z(nu, *Z).min() < 60 and z(nu, *Z).max() > 200, 'le secret est lisible sans masque (témoin)')
    ok(z(m, *Z).max() == 0 and z(s, *Z).max() == 0, 'PNG : zone noire à 0 sur tous les pixels, avec et sans filigrane')
    ok(z(a('p1.jpg'), .09, .34, .74, .37).max() <= 2, f"JPEG : zone noire, valeur max {z(a('p1.jpg'), .09, .34, .74, .37).max()}")
    ok((nu == sr).all(), 'sans filigrane ni masque : image identique')
    h = nu.shape[0]; ok((nu[int(h*.4):] == m[int(h*.4):]).all() and (nu[:int(h*.12)] == m[:int(h*.12)]).all(), 'rien ne change hors des zones')
    ok(z(m, .09, .135, .89, .165).std() < z(nu, .09, .135, .89, .165).std() * .4, 'zone floutée atténuée')
    p2, p3 = a('p2.png'), a('p3.png'); ok(z(p2, .06, .47, .59, .54).max() == 0, 'page 2 masquée')
    ok(z(p3, *Z).max() > 100, 'page 3 non masquée')
    q = [(np.abs(z(s, x, y, x+.5, y+.2) - z(m, x, y, x+.5, y+.2)).max(axis=2) > 8).mean() for x in (0, .5) for y in (.4, .6, .8)]
    ok(min(q) > .02, f'filigrane présent dans les 6 cadrans testés (min {min(q):.0%})')
    ok((np.abs(z(p3, .5, .7, 1, 1) - 255).max(axis=2) > 8).mean() > .02, 'filigrane aussi sur la page 3')
    for n in ('p1.png', 'p1.jpg'): i = Image.open(os.path.join(d, n)); ok(round(i.info.get('dpi', (0,))[0]) == 300, f"{n} : {i.info.get('dpi')} ppp")
    ok(all(propre(n) for n in ('p1.png', 'p2.png', 'p3.png', 'p1.jpg')), 'aucun texte, métadonnée, pièce jointe ou lien du PDF')
elif mode == 'img':
    F = os.path.join(d, '../../fixtures'); o = np.asarray(Image.open(F + '/photo.jpg').convert('RGB')).astype(int); p = a('photo.png')
    ok(p.shape == o.shape, f'taille {p.shape[1]}x{p.shape[0]}'); ok(np.abs(p[:1200] - o[:1200]).max() <= 6, f'pixels fidèles (écart max {np.abs(p[:1200] - o[:1200]).max()})')
    ok(z(p, .085, .485, .495, .555).max() == 0, 'zone noire'); ok(z(a('photo.jpg'), .09, .49, .49, .55).max() <= 2, 'zone noire en JPEG')
    ok(Image.open(d + '/tournee.jpg').size == (3000, 4000), 'photo redressée'); ok(not Image.open(d + '/tournee.jpg').getexif(), 'EXIF et GPS supprimés')
    c = Image.open(d + '/carte.png'); ok(c.size == (1501, 997), 'PNG taille'); ok(a('carte.png')[0, 0].min() == 255, 'transparence remplacée par du blanc')
    n = z(a('carte.png'), .05, .48, .9, .62).std(); f1, f10 = (z(a(f'flou-{v}.png'), .05, .48, .9, .62).std() for v in (1, 10)); ok(n > f1 > f10, f'contraste net {n:.0f}, flou 1 {f1:.0f}, flou 10 {f10:.0f}')
    ok(all(propre(n) for n in ('photo.png', 'photo.jpg', 'tournee.jpg', 'carte.png')), 'aucune métadonnée d’origine')
elif mode == 'pdfout':
    from pypdf import PdfReader
    import io, subprocess, tempfile, shutil
    dr, to = a('droit.png'), a('tourne.png'); ok(z(dr, .085, .335, .745, .375).max() == 0, 'zone noire avant rotation')
    m = np.rot90(to, 1); noir = lambda x: x.max(axis=2) == 0
    ok(m.shape == dr.shape and z(m, .085, .335, .745, .375).max() == 0, 'la zone noire a suivi la rotation')
    # hors du flou (recalculé sur la page tournée), les pixels sont identiques
    h = dr.shape[0]; ok((m[int(h*.2):] == dr[int(h*.2):]).all(), 'rotation sans perte')
    for n, nb in (('tout.pdf', 3), ('une.pdf', 1)):
        b = open(os.path.join(d, n), 'rb').read(); r = PdfReader(io.BytesIO(b), strict=True)
        ok(len(r.pages) == nb, f'{n} : {nb} page(s)')
        ok(not r.metadata and not r.attachments and '/ID' not in r.trailer and not any('/Annots' in p for p in r.pages) and not any(p.extract_text().strip() for p in r.pages), 'ni texte, ni métadonnée, ni lien, ni pièce jointe')
        ok(sorted(r.trailer['/Root'].keys()) == ['/Pages', '/Type'] and not any(s in b for s in LONGS), 'contenu réduit aux images')
        if shutil.which('qpdf'): q = subprocess.run(['qpdf', '--check', os.path.join(d, n)], capture_output=True, text=True); ok(q.returncode == 0, 'qpdf : structure valide')
    r = PdfReader(os.path.join(d, 'tout.pdf')); t = [[round(float(v)) for v in p.mediabox[2:]] for p in r.pages]
    ok(t == [[842, 595], [842, 595], [595, 842]], f'pages en taille réelle : {t}')
    im = [np.asarray(p.images[0].image.convert('RGB')).astype(int) for p in r.pages]
    ok(z(np.rot90(im[0], 1), .09, .34, .74, .37).max() <= 2 and z(im[1], .06, .47, .59, .54).max() <= 2, 'zones noires dans le PDF'); ok(z(im[2], .085, .335, .745, .375).max() > 100, 'page 3 non masquée')
elif mode == 'heic':
    import pillow_heif; pillow_heif.register_heif_opener(); F = os.path.join(d, '../../fixtures')
    o = np.asarray(Image.open(F + '/IMG_0001.HEIC').convert('RGB')).astype(int); p = a('heic-1.png')
    ok(p.shape == o.shape and np.abs(p - o).mean() < 2, f'même image que le décodeur de référence {p.shape[1]}x{p.shape[0]}, écart moyen {np.abs(p - o).mean() if p.shape == o.shape else "-"}')
    c = a('heic-2.png')[100, 100]; ok(c[0] >= 208, f'couleurs Display P3 converties : {c}')
    ok(propre('heic-1.png'), 'EXIF et GPS supprimés'); b = open(d + '/photo.pdf', 'rb').read(); ok(b.startswith(b'%PDF') and not any(s in b for s in LONGS), 'photo en PDF')
else:
    i = np.asarray(Image.open(d).convert('RGB')).astype(int); h, w = i.shape[:2]; g, r = i[h//2, w//4], i[h//2, 3*w//4]
    if mode == 'deux': ok(g[0] > 150 and g[2] < 80 and r[2] > 150 and r[0] < 80, f'{g} {r}')
    if mode == 'fax': ok(abs(g[0] - r[0]) > 200, f'{g} {r}')
    if mode == 'texte': ok((i.min(axis=2) < 128).mean() > .005, f'{(i.min(axis=2) < 128).mean():.1%} encré')
sys.exit(bad > 0)
