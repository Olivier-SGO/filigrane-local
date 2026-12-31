"""Crée des documents entièrement fictifs pour les tests."""
import io, os
from PIL import Image, ImageDraw, ImageFont, PngImagePlugin
from pypdf import PdfReader, PdfWriter
from pypdf.generic import *
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A4, landscape
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
D = os.path.join(os.path.dirname(__file__), 'fixtures'); os.makedirs(D, exist_ok=True)
f = lambda n: os.path.join(D, n)
SECRET = 'SECRET-7788-ZEBULON'

# 1. PDF multipage : portrait, paysage, formulaire, lien, script, pièce jointe, métadonnées
c = canvas.Canvas(f('tmp.pdf'), pagesize=A4); c.setTitle('METADONNEE-FICTIVE'); c.setAuthor('AUTEUR-FICTIF')
for n in (1, 2, 3):
    w, h = landscape(A4) if n == 2 else A4
    c.setPageSize((w, h)); c.setFont('Helvetica-Bold', 26); c.drawString(60, h - 80, f'Contrat fictif, page {n}')
    c.setFont('Helvetica', 14); c.drawString(60, h - 130, 'Nom : Camille Exemple - 12 rue Imaginaire, 00000 Nulleville')
    c.setFont('Courier-Bold', 22); c.drawString(60, h - 300, f'{SECRET}-{n}')
    c.setFont('Times-Roman', 12)
    for i in range(12): c.drawString(60, h - 340 - 16 * i, 'Texte fictif de remplissage : éàçùô œ € « guillemets » ' * 1)
    if n == 1:
        c.linkURL('https://exemple.invalid/', (60, h - 140, 300, h - 120))
        c.acroForm.textfield(name='champ', value='CHAMP-FICTIF', x=60, y=60, width=200, height=24)
    c.showPage()
c.save()
w = PdfWriter(clone_from=f('tmp.pdf')); w.add_attachment('piece.txt', b'PIECE-JOINTE-FICTIVE'); w.add_js("app.alert('SCRIPT-FICTIF')")
w.write(f('Contrat été.pdf'))
# 2. PDF protégé par mot de passe
w = PdfWriter(clone_from=f('tmp.pdf')); w.encrypt('sesame', algorithm='AES-256'); w.write(f('protege.pdf')); os.remove(f('tmp.pdf'))
# 3. Cas de rendu : JPEG 2000, télécopie (CCITT), police japonaise non intégrée, page tournée, A0
im = Image.new('RGB', (600, 400), (200, 30, 30)); ImageDraw.Draw(im).rectangle((300, 0, 599, 399), fill=(20, 60, 200))
def with_image(data, filt, cs, bpc, size, parms=None):
    w = PdfWriter(); p = w.add_blank_page(300, 200); s = StreamObject(); s._data = data
    s.update({NameObject('/Type'): NameObject('/XObject'), NameObject('/Subtype'): NameObject('/Image'), NameObject('/Width'): NumberObject(size[0]),
      NameObject('/Height'): NumberObject(size[1]), NameObject('/ColorSpace'): NameObject(cs), NameObject('/BitsPerComponent'): NumberObject(bpc), NameObject('/Filter'): NameObject(filt)})
    if parms: s[NameObject('/DecodeParms')] = DictionaryObject({NameObject(k): NumberObject(v) for k, v in parms.items()})
    ct = StreamObject(); ct._data = b'q 300 0 0 200 0 0 cm /I Do Q'
    p[NameObject('/Contents')] = w._add_object(ct); p[NameObject('/Resources')] = DictionaryObject({NameObject('/XObject'): DictionaryObject({NameObject('/I'): w._add_object(s)})})
    return w
b = io.BytesIO(); im.save(b, 'JPEG2000'); with_image(b.getvalue(), '/JPXDecode', '/DeviceRGB', 8, im.size).write(f('jpeg2000.pdf'))
fx = Image.new('1', (600, 400), 1); ImageDraw.Draw(fx).rectangle((300, 0, 599, 399), fill=0)
b = io.BytesIO(); fx.save(b, 'TIFF', compression='group4'); t = Image.open(b); o, l = t.tag_v2[273], t.tag_v2[279]; assert len(o) == 1
with_image(b.getvalue()[o[0]:o[0] + l[0]], '/CCITTFaxDecode', '/DeviceGray', 1, fx.size, {'/K': -1, '/Columns': 600, '/Rows': 400}).write(f('telecopie.pdf'))
pdfmetrics.registerFont(UnicodeCIDFont('HeiseiKakuGo-W5'))
c = canvas.Canvas(f('japonais.pdf'), pagesize=(300, 200)); c.setFont('HeiseiKakuGo-W5', 40); c.drawString(20, 90, '見本書類'); c.showPage(); c.save()
c = canvas.Canvas(f('A0.pdf'), pagesize=(2384, 3370)); c.setFont('Helvetica', 200); c.drawString(200, 1500, 'Plan fictif'); c.showPage(); c.save()
c = canvas.Canvas(f('long.pdf'), pagesize=A4)
for n in range(1, 41): c.setFont('Helvetica', 60); c.drawString(100, 500, f'Page {n}'); c.showPage()
c.save()
# 4. Images
font = ImageFont.load_default(90)
im = Image.new('RGB', (4000, 3000), (235, 232, 220)); d = ImageDraw.Draw(im); d.text((400, 300), 'PHOTO FICTIVE', fill=0, font=font); d.text((400, 1500), SECRET, fill=0, font=font)
im.save(f('photo.jpg'), quality=93, dpi=(72, 72), comment=b'COMMENTAIRE-FICTIF')
ex = Image.Exif(); ex[274] = 6; ex[315] = 'AUTEUR-FICTIF'; ex.get_ifd(0x8825)[1] = 'N'; ex.get_ifd(0x8825)[2] = (48.0, 51.0, 0.0); im.save(f('photo-tournee.jpg'), quality=93, exif=ex)
im = Image.new('RGBA', (1501, 997), (0, 0, 0, 0)); d = ImageDraw.Draw(im); d.text((100, 100), 'CARTE FICTIVE', fill=(20, 20, 120, 255), font=font); d.text((100, 500), SECRET, fill=(0, 0, 0, 255), font=font)
pi = PngImagePlugin.PngInfo(); pi.add_text('Auteur', 'AUTEUR-FICTIF'); im.save(f('carte.png'), pnginfo=pi)
# 5. Photos d'iPhone fictives : HEIC sRGB, puis Display P3 avec orientation
import pillow_heif
pillow_heif.register_heif_opener()
h = Image.new('RGB', (1600, 1200), (235, 232, 220)); d = ImageDraw.Draw(h); d.rectangle((0, 0, 399, 299), fill=(200, 30, 30)); d.text((300, 600), SECRET, fill=0, font=font)
h.save(f('IMG_0001.HEIC'), quality=95, exif=ex.tobytes())
h.save(f('IMG_0002.HEIC'), quality=95, color_primaries=12, transfer_characteristics=13, matrix_coefficients=6, full_range_flag=1)
open(f('faux.pdf'), 'w').write('ceci est un texte'); open(f('abime.pdf'), 'wb').write(b'%PDF-1.7\n' + os.urandom(3000))
print(sorted(os.listdir(D)))
