/* Filigrane-local : logique de l'application (aucun accès réseau, aucun stockage). */
(function () {
'use strict';
const $ = id => document.getElementById(id);
const PDF_DPI = 300;
const MAX_SIDE = 16000;          // limite courante des navigateurs
const MAX_AREA = 100e6;          // environ 400 Mo par page en mémoire
const DEFAULTS = { text: '', size: 45, angle: 35, transp: 70, strength: 6 };
const nf = new Intl.NumberFormat('fr-FR');

let doc = null;        // { kind, name, pages, pdf?, task?, worker?, pw?, bitmap? }
let cur = 1;
let base = null;       // page courante en pleine résolution : { canvas, dpi, reduced }
let small = null;      // version réduite de la page, pour l'aperçu
let zones = new Map(); // numéro de page -> [{x,y,w,h,mode}], coordonnées de 0 à 1
let names = new Map(); // numéro de page (0 : PDF complet) -> nom choisi par l'utilisateur
let turns = new Map(); // numéro de page -> quarts de tour vers la droite
let urls = [];
let zoom = 1, panning = false, token = 0, stopAsked = false, raf = 0, msgTimer = 0;

/* ---------- Petits outils ---------- */
const nextFrame = () => new Promise(r => setTimeout(r, 30));
function say(text) {
  clearTimeout(msgTimer);
  $('message').textContent = text; $('message').hidden = !text;
  if (text) msgTimer = setTimeout(() => say(''), 14000);
}
let lastFocus = null;
function busy(text, canStop) {
  if (text && !$('main').inert) lastFocus = document.activeElement;
  $('main').inert = !!text; // rien n'est modifiable pendant un traitement
  if (!text && lastFocus) { lastFocus.focus({ preventScroll: true }); lastFocus = null; }
  $('busy').hidden = !text; $('stop').hidden = !canStop;
  if (text) $('busyText').textContent = text;
}
function free(canvas) { if (canvas) { canvas.width = 0; canvas.height = 0; } }
function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true });
  let ok = false;
  try { // un canevas trop grand reste vide sans erreur : on le vérifie
    x.fillStyle = '#fff'; x.fillRect(0, 0, w, h);
    const p = x.getImageData(w - 1, h - 1, 1, 1).data;
    ok = p[3] === 255 && p[0] > 200;
  } catch (e) { /* ok reste faux */ }
  if (!ok) { free(c); throw new Error('CANVAS'); }
  return c;
}
const rad = d => d * Math.PI / 180;
const settings = () => ({
  text: $('text').value.trim(), size: +$('size').value, angle: +$('angle').value,
  alpha: 1 - $('transp').value / 100, strength: +$('strength').value,
  mark: $('withMark').checked, mask: $('withMask').checked
});
const zonesOf = n => zones.get(n) || [];
const mode = () => document.querySelector('input[name=mode]:checked').value;
const format = () => document.querySelector('input[name=format]:checked').value;

/* ---------- Composition : même code pour l'aperçu et pour l'export ---------- */
function toPixels(z, w, h) { // arrondi vers l'extérieur : rien ne dépasse du masque
  const x = Math.max(0, Math.floor(z.x * w)), y = Math.max(0, Math.floor(z.y * h));
  const x2 = Math.min(w, Math.ceil((z.x + z.w) * w)), y2 = Math.min(h, Math.ceil((z.y + z.h) * h));
  return { x, y, w: Math.max(1, x2 - x), h: Math.max(1, y2 - y) };
}
function boxBlur(src, w, h, r) {
  const tmp = new Float32Array(src.length), n = 2 * r + 1;
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < h; y++) for (let c = 0; c < 3; c++) {
      const row = y * w; let s = 0;
      for (let i = -r; i <= r; i++) s += src[(row + Math.min(w - 1, Math.max(0, i))) * 3 + c];
      for (let x = 0; x < w; x++) {
        tmp[(row + x) * 3 + c] = s / n;
        s += src[(row + Math.min(w - 1, x + r + 1)) * 3 + c] - src[(row + Math.max(0, x - r)) * 3 + c];
      }
    }
    for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
      let s = 0;
      for (let i = -r; i <= r; i++) s += tmp[(Math.min(h - 1, Math.max(0, i)) * w + x) * 3 + c];
      for (let y = 0; y < h; y++) {
        src[(y * w + x) * 3 + c] = s / n;
        s += tmp[(Math.min(h - 1, y + r + 1) * w + x) * 3 + c] - tmp[(Math.max(0, y - r) * w + x) * 3 + c];
      }
    }
  }
}
function blurZone(ctx, r, radius) {
  // 1) moyenne par blocs (perte réelle de détail), 2) flou, 3) agrandissement
  const f = Math.max(1, Math.floor(radius / 3));
  const sw = Math.ceil(r.w / f), sh = Math.ceil(r.h / f);
  const px = ctx.getImageData(r.x, r.y, r.w, r.h).data;
  const sum = new Float32Array(sw * sh * 3), cnt = new Uint32Array(sw * sh);
  for (let y = 0, i = 0; y < r.h; y++) {
    const line = Math.floor(y / f) * sw;
    for (let x = 0; x < r.w; x++, i += 4) {
      const k = line + Math.floor(x / f);
      sum[k * 3] += px[i]; sum[k * 3 + 1] += px[i + 1]; sum[k * 3 + 2] += px[i + 2]; cnt[k]++;
    }
  }
  for (let k = 0; k < cnt.length; k++) for (let c = 0; c < 3; c++) sum[k * 3 + c] /= cnt[k];
  boxBlur(sum, sw, sh, Math.max(1, Math.round(radius / f)));
  const c = document.createElement('canvas'); c.width = sw; c.height = sh;
  const cx = c.getContext('2d'), out = cx.createImageData(sw, sh);
  for (let k = 0; k < cnt.length; k++) {
    out.data[k * 4] = sum[k * 3]; out.data[k * 4 + 1] = sum[k * 3 + 1];
    out.data[k * 4 + 2] = sum[k * 3 + 2]; out.data[k * 4 + 3] = 255;
  }
  cx.putImageData(out, 0, 0);
  ctx.save();
  ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
  ctx.fillStyle = `rgb(${sum[0] | 0},${sum[1] | 0},${sum[2] | 0})`; ctx.fillRect(r.x, r.y, r.w, r.h);
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(c, r.x, r.y, sw * f, sh * f);
  ctx.restore(); free(c);
}
function drawWatermark(ctx, w, h, s) {
  const k = Math.sqrt(w * h) / 1000, W = w / k, H = h / k, a = rad(-s.angle);
  ctx.save();
  ctx.scale(k, k); ctx.translate(W / 2, H / 2); ctx.rotate(a);
  ctx.font = `bold ${s.size}px Arial, "Liberation Sans", Helvetica, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.globalAlpha = s.alpha; ctx.lineJoin = 'round';
  const tw = ctx.measureText(s.text).width;
  const dx = tw + s.size * 1.6, dy = s.size * 2.4;
  const R = Math.hypot(W, H) / 2, ny = Math.ceil(R / dy), nx = Math.ceil(R / dx) + 1;
  const cos = Math.cos(a), sin = Math.sin(a);
  const ex = Math.abs(cos) * tw / 2 + s.size, ey = Math.abs(sin) * tw / 2 + s.size;
  for (let j = -ny; j <= ny; j++) for (let i = -nx; i <= nx; i++) {
    const x = (i + (j & 1 ? 0.5 : 0)) * dx, y = j * dy;
    const X = x * cos - y * sin, Y = x * sin + y * cos;
    if (Math.abs(X) > W / 2 + ex || Math.abs(Y) > H / 2 + ey) continue;
    // liseré clair : le texte reste lisible sur un fond sombre
    ctx.strokeStyle = '#fff'; ctx.lineWidth = s.size * 0.07; ctx.strokeText(s.text, x, y);
    ctx.fillStyle = '#3c4a54'; ctx.fillText(s.text, x, y);
  }
  ctx.restore();
}
function compose(source, w, h, list, s) {
  const out = makeCanvas(w, h), ctx = out.getContext('2d');
  ctx.drawImage(source, 0, 0, w, h);
  const rects = s.mask ? list.map(z => ({ ...toPixels(z, w, h), mode: z.mode })) : [];
  const black = rects.filter(r => r.mode === 'black');
  const paint = () => { ctx.fillStyle = '#000'; for (const r of black) ctx.fillRect(r.x, r.y, r.w, r.h); };
  paint(); // avant le flou, pour qu'un flou voisin ne diffuse pas ce qui est noirci
  const radius = Math.max(2, Math.min(w, h) * (0.003 + 0.0035 * s.strength));
  for (const r of rects) if (r.mode === 'blur') blurZone(ctx, r, radius);
  if (s.mark && s.text) drawWatermark(ctx, w, h, s);
  paint(); // en dernier : le noir reste uni
  return { canvas: out, black };
}
function blackIsBlack(canvas, black) { // relecture des pixels avant tout export
  const ctx = canvas.getContext('2d');
  for (const r of black) {
    const d = ctx.getImageData(r.x, r.y, r.w, r.h).data;
    for (let i = 0; i < d.length; i += 4) if (d[i] > 3 || d[i + 1] > 3 || d[i + 2] > 3 || d[i + 3] < 252) return false;
  }
  return true;
}

/* ---------- Lecture des fichiers ---------- */
function sniff(b) {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return 'image/png';
  if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'image/jpeg';
  const tag = i => String.fromCharCode(...b.subarray(i, i + 4));
  if (b.length > 32 && tag(4) === 'ftyp') {
    const end = Math.min(b.length - 4, 96, ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0);
    for (let i = 8; i < end; i += 4) if (['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx'].includes(tag(i))) return 'image/heic';
  }
  const n = Math.min(b.length - 4, 1024);
  for (let i = 0; i < n; i++) if (b[i] === 0x25 && b[i + 1] === 0x50 && b[i + 2] === 0x44 && b[i + 3] === 0x46 && b[i + 4] === 0x2D) return 'application/pdf';
  return null;
}
function headerSize(b, type) { // dimensions inscrites dans le fichier image
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  try {
    if (type === 'image/png') return { w: v.getUint32(16), h: v.getUint32(20) };
    for (let i = 2; i < b.length - 9;) {
      if (b[i] !== 0xFF) { i++; continue; }
      const m = b[i + 1];
      if (m === 0xFF) { i++; continue; }
      if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) return { w: v.getUint16(i + 7), h: v.getUint16(i + 5) };
      if (m === 0x01 || (m >= 0xD0 && m <= 0xD8)) { i += 2; continue; }
      i += 2 + v.getUint16(i + 2);
    }
  } catch (e) { /* en-tête illisible */ }
  return null;
}
let assets = null;
class EmbeddedData { // fournit à PDF.js polices, tables et décodeurs intégrés à la page
  async fetch({ filename }) {
    if (!assets) assets = JSON.parse($('pdf-assets').textContent);
    const s = assets[filename];
    if (!s) throw new Error('Ressource absente : ' + filename);
    const bin = atob(s), out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
}
function askPassword(wrong) {
  return new Promise(res => {
    const d = $('pwDialog');
    $('pwText').textContent = wrong ? 'Ce mot de passe ne convient pas. Essayez encore.' : 'Saisissez son mot de passe pour l’ouvrir. Il n’est ni enregistré ni envoyé.';
    $('pw').value = '';
    const end = v => { $('pw').value = ''; d.oncancel = $('pwYes').onclick = $('pwNo').onclick = $('pw').onkeydown = null; if (d.open) d.close(); res(v); };
    $('pwYes').onclick = () => end($('pw').value);
    $('pwNo').onclick = () => end(null);
    $('pw').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); end($('pw').value); } };
    d.oncancel = () => end(null);
    d.showModal();
  });
}
async function openPdf(bytes, name) {
  const lib = window.pdfjsLib;
  const url = URL.createObjectURL(new Blob([$('pdf-worker').textContent], { type: 'text/javascript' }));
  const worker = new Worker(url);
  const pw = new lib.PDFWorker({ port: worker });
  const task = lib.getDocument({
    data: bytes, worker: pw, BinaryDataFactory: EmbeddedData, useWorkerFetch: false,
    disableWorkerRendering: true, enableXfa: false, verbosity: 0
  });
  const d = { kind: 'pdf', name, task, pw, worker };
  let cancelled = false;
  try {
    const failed = new Promise((_, rej) => { worker.onerror = () => rej(new Error('WORKER')); });
    task.onPassword = async (update, reason) => {
      busy('');
      const p = await askPassword(reason === lib.PasswordResponses.INCORRECT_PASSWORD);
      if (p === null) { cancelled = true; update(new Error('CANCEL')); } else { busy('Ouverture du document…'); update(p); }
    };
    d.pdf = await Promise.race([task.promise, failed]);
    d.pages = d.pdf.numPages;
    return d;
  } catch (e) {
    closeDoc(d);
    throw cancelled ? new Error('CANCEL') : e;
  } finally { URL.revokeObjectURL(url); }
}
function isP3(b) { // les iPhone enregistrent en Display P3 : à signaler pour garder les bonnes couleurs
  const t = new TextDecoder('latin1').decode(b.subarray(0, 65536));
  return /D\0?i\0?s\0?p\0?l\0?a\0?y\0? \0?P\0?3/.test(t) || t.includes('colrnclx\0\x0c');
}
async function decodeHeic(bytes) {
  try { return await createImageBitmap(new Blob([bytes], { type: 'image/heic' })); } catch (e) { /* seul Safari sait le faire */ }
  const wasm = await new EmbeddedData().fetch({ filename: 'libheif.wasm' });
  const url = URL.createObjectURL(new Blob([$('heic-worker').textContent], { type: 'text/javascript' }));
  const worker = new Worker(url);
  try {
    const r = await new Promise((res, rej) => {
      worker.onmessage = e => e.data.error ? rej(new Error(e.data.error === 'CANVAS' ? 'CANVAS' : 'HEIC')) : res(e.data);
      worker.onerror = () => rej(new Error('HEIC'));
      worker.postMessage({ bytes, wasm, p3: isP3(bytes) }, [wasm.buffer]);
    });
    const c = makeCanvas(r.w, r.h);
    c.getContext('2d').putImageData(new ImageData(r.data, r.w, r.h), 0, 0);
    return c;
  } finally { worker.terminate(); URL.revokeObjectURL(url); }
}
async function openImage(bytes, type, name) {
  if (type === 'image/heic') return { kind: 'image', name, bitmap: await decodeHeic(bytes), pages: 1, reduced: false };
  const size = headerSize(bytes, type);
  if (size && (size.w > MAX_SIDE * 2 || size.h > MAX_SIDE * 2 || size.w * size.h > 260e6)) throw new Error('CANVAS');
  const bitmap = await createImageBitmap(new Blob([bytes], { type }));
  const same = !size || size.w * size.h === bitmap.width * bitmap.height;
  return { kind: 'image', name, bitmap, pages: 1, reduced: !same };
}
function closeDoc(d) {
  if (!d) return;
  if (d.bitmap) { if (d.bitmap.close) d.bitmap.close(); else free(d.bitmap); }
  if (d.task) { try { d.task.destroy().catch(() => {}); } catch (e) { /* déjà fermé */ } }
  if (d.pw) { try { d.pw.destroy(); } catch (e) { /* déjà fermé */ } }
  if (d.worker) d.worker.terminate();
  d.pdf = d.task = d.pw = d.worker = d.bitmap = null;
}
function turned(src, q) { // rotation exacte par quarts de tour, sans perte
  const w = src.width, h = src.height, c = q % 2 ? makeCanvas(h, w) : makeCanvas(w, h), x = c.getContext('2d');
  x.translate(c.width / 2, c.height / 2); x.rotate(q * Math.PI / 2);
  x.imageSmoothingEnabled = false; x.drawImage(src, -w / 2, -h / 2);
  return c;
}
async function rasterise(d, n) {
  const r = await rasteriseRaw(d, n), q = d === doc ? turns.get(n) || 0 : 0;
  if (!q) return r;
  try { return { ...r, canvas: turned(r.canvas, q) }; } finally { free(r.canvas); }
}
async function rasteriseRaw(d, n) {
  if (d.kind === 'image') {
    const c = makeCanvas(d.bitmap.width, d.bitmap.height); // fond blanc sous les transparences
    c.getContext('2d').drawImage(d.bitmap, 0, 0);
    return { canvas: c, dpi: 0, reduced: d.reduced };
  }
  const page = await d.pdf.getPage(n);
  const one = page.getViewport({ scale: 1 }), want = PDF_DPI / 72;
  let scale = Math.min(want, MAX_SIDE / one.width, MAX_SIDE / one.height, Math.sqrt(MAX_AREA / (one.width * one.height)));
  let canvas = null;
  while (!canvas) {
    try { canvas = makeCanvas(Math.max(1, Math.round(one.width * scale)), Math.max(1, Math.round(one.height * scale))); }
    catch (e) { scale *= 0.85; if (scale < 0.5) throw e; }
  }
  try {
    await page.render({ canvas, viewport: page.getViewport({ scale }), background: '#ffffff' }).promise;
  } catch (e) { free(canvas); throw e; }
  page.cleanup();
  return { canvas, dpi: Math.round(scale * 72), reduced: scale < want * 0.999 };
}

/* ---------- Chargement et navigation ---------- */
const ERRORS = {
  TYPE: 'Ce fichier ne peut pas être ouvert. Choisissez un PDF ou une image JPEG, PNG ou HEIC.',
  HEIC: 'Cette photo HEIC n’a pas pu être lue. Enregistrez-la en JPEG, puis réessayez.',
  CANVAS: 'Ce document est trop grand pour ce navigateur. Essayez sur un ordinateur, avec Chrome ou Firefox.',
  WORKER: 'Le lecteur de PDF n’a pas pu démarrer. Mettez votre navigateur à jour, puis réessayez.'
};
function explain(e) {
  if (e && e.message === 'CANCEL') return '';
  if (e && e.message === 'CANVAS' && !$('canvasNote').hidden) return 'La protection contre le pistage de ce navigateur empêche de traiter l’image. Utilisez un autre navigateur.';
  return ERRORS[e && e.message] || 'Ce document n’a pas pu être ouvert. Il est peut-être abîmé.';
}
async function load(file) {
  if (!file) return;
  const t = ++token;
  say(''); busy('Ouverture du document…');
  let fresh = null;
  try {
    await nextFrame();
    const bytes = new Uint8Array(await file.arrayBuffer());
    const type = sniff(bytes);
    if (!type) throw new Error('TYPE');
    fresh = type === 'application/pdf' ? await openPdf(bytes, file.name) : await openImage(bytes, type, file.name);
    const first = await rasterise(fresh, 1);
    if (t !== token) { free(first.canvas); closeDoc(fresh); return; }
    dropDocument();
    doc = fresh; base = first; cur = 1; zoom = 1;
    $('main').classList.remove('empty');
    $('viewer').hidden = $('steps').hidden = false;
    $('docName').hidden = false; $('docName').textContent = file.name;
    $('pick').textContent = 'Choisir un autre fichier'; $('pick').classList.remove('primary');
    $('pagesBar').hidden = $('makeAll').hidden = $('allPagesHint').hidden = doc.pages < 2;
    labels();
    pageChanged();
  } catch (e) {
    if (fresh !== doc) closeDoc(fresh);
    if (t === token) say(explain(e));
  } finally { if (t === token) busy(''); $('file').value = ''; }
}
async function rotate() {
  if (!doc) return;
  const t = ++token;
  busy('Rotation de la page…'); await nextFrame();
  try {
    const c = turned(base.canvas, 1);
    if (t !== token) { free(c); return; }
    free(base.canvas); base = { ...base, canvas: c };
    turns.set(cur, ((turns.get(cur) || 0) + 1) % 4);
    zones.set(cur, zonesOf(cur).map(z => ({ x: 1 - z.y - z.h, y: z.x, w: z.h, h: z.w, mode: z.mode }))); // les zones suivent
    changed(); pageChanged();
  } catch (e) { if (t === token) say(explain(e)); }
  finally { if (t === token) busy(''); }
}
async function goTo(n) {
  if (!doc || n < 1 || n > doc.pages || n === cur) return;
  const t = ++token;
  busy(`Affichage de la page ${n}…`); await nextFrame();
  try {
    const b = await rasterise(doc, n);
    if (t !== token) { free(b.canvas); return; }
    free(base && base.canvas); base = b; cur = n;
    pageChanged();
  } catch (e) { if (t === token) say('Cette page n’a pas pu être affichée.'); }
  finally { if (t === token) busy(''); }
}
function pageChanged() {
  $('pageLabel').textContent = `Page ${cur} sur ${doc.pages}`;
  $('prev').disabled = cur === 1; $('next').disabled = cur === doc.pages;
  $('name').value = nameOf(nameKey());
  const c = base.canvas;
  $('info').textContent = `Image finale : ${nf.format(c.width)} × ${nf.format(c.height)} pixels` +
    (base.dpi ? ` (${base.dpi} ppp)` : '') + '. L’aperçu montre l’image telle qu’elle sera créée.';
  if (base.reduced) say(base.dpi
    ? `Cette page est très grande : elle est convertie à ${base.dpi} ppp au lieu de ${PDF_DPI}.`
    : 'Ce navigateur a réduit la taille de votre image. Essayez sur un ordinateur pour garder la taille d’origine.');
  refreshZones(); layout();
}

/* ---------- Aperçu ---------- */
function layout() {
  if (!base) return;
  const st = $('stage'), c = base.canvas, pad = 32;
  const fit = Math.min((st.clientWidth - pad) / c.width, (st.clientHeight - pad) / c.height);
  const cssW = Math.max(40, c.width * fit * zoom), cssH = cssW * c.height / c.width;
  const v = $('view');
  v.style.width = cssW + 'px'; v.style.height = cssH + 'px';
  $('marks').style.width = cssW + 'px'; $('marks').style.height = cssH + 'px';
  const k = Math.min(1, cssW * Math.min(2, window.devicePixelRatio || 1) / c.width, 3000 / Math.max(c.width, c.height));
  const w = Math.max(1, Math.round(c.width * k)), h = Math.max(1, Math.round(c.height * k));
  if (!small || small.width !== w || small.height !== h || small.source !== c) {
    free(small);
    small = makeCanvas(w, h); small.source = c;
    let from = c; // réductions successives par deux : texte lisible dans tous les navigateurs
    while (from.width > w * 2 && from.height > h * 2) {
      const half = makeCanvas(Math.ceil(from.width / 2), Math.ceil(from.height / 2));
      half.getContext('2d').drawImage(from, 0, 0, half.width, half.height);
      if (from !== c) free(from);
      from = half;
    }
    const x = small.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(from, 0, 0, w, h);
    if (from !== c) free(from);
  }
  $('zoomOut').disabled = zoom <= 1; $('zoomIn').disabled = zoom >= 5;
  const touch = window.matchMedia('(any-pointer: coarse)').matches;
  $('pan').hidden = !(touch && zoom > 1);
  if ($('pan').hidden) setPan(false);
  redraw();
}
function redraw() {
  if (!raf) raf = requestAnimationFrame(() => {
    raf = 0; if (!small) return;
    const r = compose(small, small.width, small.height, zonesOf(cur), settings());
    const v = $('view'); v.width = small.width; v.height = small.height;
    v.getContext('2d').drawImage(r.canvas, 0, 0); free(r.canvas);
  });
}
function setPan(on) {
  panning = on; $('pan').setAttribute('aria-pressed', on);
  $('pan').textContent = on ? 'Tracer une zone' : 'Déplacer la page';
  $('paper').classList.toggle('panning', on);
}
function setZoom(z) { zoom = Math.min(5, Math.max(1, z)); layout(); }

/* ---------- Zones ---------- */
function refreshZones() {
  const list = zonesOf(cur), n = list.length, multi = doc && doc.pages > 1, m = $('withMask').checked;
  $('zoneCount').textContent = (n ? `${n} zone${n > 1 ? 's' : ''} masquée${n > 1 ? 's' : ''}` : 'Aucune zone') + (multi ? ' sur cette page.' : '.');
  $('undo').disabled = $('clear').disabled = !n;
  $('strengthRow').hidden = !(mode() === 'blur' || list.some(z => z.mode === 'blur'));
  $('noMaskNote').hidden = m || ![...zones.values()].some(l => l.length);
  $('marks').replaceChildren(...(m ? [] : list.map(z => {
    const d = document.createElement('div');
    d.style.left = z.x * 100 + '%'; d.style.top = z.y * 100 + '%'; d.style.width = z.w * 100 + '%'; d.style.height = z.h * 100 + '%';
    return d;
  })));
}
let drag = null;
function point(e) {
  const r = $('view').getBoundingClientRect(), c = v => Math.min(1, Math.max(0, v));
  return { x: c((e.clientX - r.left) / r.width), y: c((e.clientY - r.top) / r.height) };
}
function dragRect(e) {
  const p = point(e);
  return { x: Math.min(p.x, drag.x), y: Math.min(p.y, drag.y), w: Math.abs(p.x - drag.x), h: Math.abs(p.y - drag.y) };
}
$('paper').addEventListener('pointerdown', e => {
  if (!base || panning || drag || e.button !== 0) return;
  e.preventDefault();
  drag = { ...point(e), id: e.pointerId };
  try { $('paper').setPointerCapture(e.pointerId); } catch (err) { /* sans conséquence */ }
});
$('paper').addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.id) return;
  const z = dragRect(e), v = $('view'), d = $('draft');
  d.className = mode(); d.hidden = false;
  d.style.left = 16 + z.x * v.clientWidth + 'px'; d.style.top = 16 + z.y * v.clientHeight + 'px';
  d.style.width = z.w * v.clientWidth + 'px'; d.style.height = z.h * v.clientHeight + 'px';
});
$('paper').addEventListener('pointerup', e => {
  if (!drag || e.pointerId !== drag.id) return;
  const z = dragRect(e), v = $('view');
  endDrag();
  if (z.w * v.clientWidth < 5 || z.h * v.clientHeight < 5) return; // simple clic
  z.mode = mode();
  zones.set(cur, [...zonesOf(cur), z]);
  $('withMask').checked = true;
  refreshZones(); changed();
});
function endDrag() { drag = null; $('draft').hidden = true; }
$('paper').addEventListener('pointercancel', endDrag);

/* ---------- Noms de fichiers ---------- */
function clean(s) {
  s = s.normalize('NFC').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').slice(0, 150);
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s)) s = '_' + s;
  return s;
}
function defaultName(n) {
  const b = clean(doc.name.replace(/\.(pdf|jpe?g|png|hei[cf])$/i, '')) || 'document';
  return b + (doc.pages > 1 && n ? `-page-${n}` : '') + '-filigrane';
}
const nameKey = () => format() === 'pdf' ? 0 : cur;
const nameOf = n => names.get(n) || defaultName(n);

/* ---------- Export ---------- */
function clearResults() {
  for (const u of urls) URL.revokeObjectURL(u);
  urls = []; $('results').replaceChildren();
}
function changed() { // tout changement périme les images déjà créées
  if (urls.length) {
    clearResults();
    const p = document.createElement('p'); p.className = 'note';
    p.textContent = 'Vous avez fait une modification : créez à nouveau le fichier.';
    $('results').append(p);
  }
  redraw();
}
const CRC = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const KEEP = ['IHDR', 'PLTE', 'tRNS', 'sRGB', 'IDAT', 'IEND'];
async function finish(blob, type, dpi) { // ne garde que l'image, et inscrit la résolution d'impression
  const b = new Uint8Array(await blob.arrayBuffer());
  if (type === 'image/jpeg') {
    if (dpi && b[2] === 0xFF && b[3] === 0xE0 && b[6] === 0x4A && b[7] === 0x46) {
      b[13] = 1; b[14] = b[16] = dpi >> 8; b[15] = b[17] = dpi & 255;
    }
    return new Blob([b], { type });
  }
  const view = new DataView(b.buffer), parts = [b.subarray(0, 8)];
  for (let i = 8; i + 12 <= b.length;) {
    const len = view.getUint32(i), end = i + 12 + len, id = String.fromCharCode(...b.subarray(i + 4, i + 8));
    if (KEEP.includes(id)) parts.push(b.subarray(i, end));
    if (id === 'IHDR' && dpi) parts.push(physChunk(dpi));
    i = end;
  }
  return new Blob(parts, { type });
}
function physChunk(dpi) {
  const c = new Uint8Array(21), v = new DataView(c.buffer), ppm = Math.round(dpi / 0.0254);
  v.setUint32(0, 9); c.set([0x70, 0x48, 0x59, 0x73], 4); v.setUint32(8, ppm); v.setUint32(12, ppm); c[16] = 1;
  let crc = 0xFFFFFFFF; for (let i = 4; i < 17; i++) crc = CRC[(crc ^ c[i]) & 255] ^ (crc >>> 8);
  v.setUint32(17, (crc ^ 0xFFFFFFFF) >>> 0);
  return c;
}
async function exportPage(source, n) {
  const type = format() === 'png' ? 'image/png' : 'image/jpeg', c0 = source.canvas;
  const { canvas, black } = compose(c0, c0.width, c0.height, zonesOf(n), settings());
  try {
    if (!blackIsBlack(canvas, black)) throw new Error('MASK');
    const blob = await new Promise(r => canvas.toBlob(r, type, 0.92));
    if (!blob || blob.type !== type) throw new Error('ENCODE');
    return await finish(blob, type, source.dpi);
  } finally { free(canvas); }
}
// PDF minimal : une image JPEG par page, sans texte, sans date, sans auteur ni autre métadonnée.
function buildPdf(pages) {
  const parts = [], offsets = []; let size = 0, id = 0;
  const put = p => { parts.push(p); size += p.size === undefined ? p.length : p.size; }; // texte ASCII ou Blob
  const obj = body => { offsets.push(size); put(`${++id} 0 obj\n`); body(); put('\nendobj\n'); };
  put('%PDF-1.4\n');
  obj(() => put('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(() => put(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`));
  for (const p of pages) {
    // taille réelle si la résolution est connue (PDF), sinon la photo est ajustée à une feuille A4
    const k = p.dpi ? 72 / p.dpi : Math.min(595.28 / Math.min(p.w, p.h), 841.89 / Math.max(p.w, p.h));
    const w = (p.w * k).toFixed(2), h = (p.h * k).toFixed(2), draw = `q ${w} 0 0 ${h} 0 0 cm /I Do Q`;
    obj(() => put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Contents ${id + 1} 0 R /Resources << /XObject << /I ${id + 2} 0 R >> >> >>`));
    obj(() => put(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`));
    obj(() => {
      put(`<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.blob.size} >>\nstream\n`);
      put(p.blob); put('\nendstream');
    });
  }
  const start = size;
  put(`xref\n0 ${id + 1}\n0000000000 65535 f \n` + offsets.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join(''));
  put(`trailer\n<< /Size ${id + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}
function addLink(blob, filename) {
  const url = URL.createObjectURL(blob); urls.push(url);
  const a = document.createElement('a'), s = document.createElement('small');
  a.href = url; a.download = filename;
  a.append('Télécharger ' + filename, s);
  s.textContent = blob.size > 1e5 ? `${(blob.size / 1e6).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Mo` : `${Math.ceil(blob.size / 1000)} ko`;
  a.addEventListener('click', () => { a.classList.add('done'); s.textContent = 'Regardez dans votre dossier de téléchargements'; });
  $('results').append(a);
  return a;
}
const EXT = { jpeg: '.jpg', png: '.png', pdf: '.pdf' };
async function run(pages) {
  if (!doc) return;
  const t = ++token, d = doc, used = new Set(), pdf = format() === 'pdf' ? [] : null, ext = EXT[format()];
  clearResults(); say(''); stopAsked = false;
  let first = null;
  try {
    for (const n of pages) {
      busy(pages.length > 1 ? `Préparation de la page ${n} sur ${pages.length}…` : pdf ? 'Création du PDF…' : 'Création de l’image…', pages.length > 1);
      await nextFrame();
      if (stopAsked || t !== token) break;
      const src = n === cur ? base : await rasterise(d, n);
      const dim = { w: src.canvas.width, h: src.canvas.height, dpi: src.dpi };
      let blob;
      try { blob = await exportPage(src, n); } finally { if (src !== base) free(src.canvas); }
      if (t !== token) break;
      if (pdf) { pdf.push({ blob, ...dim }); continue; }
      let name = nameOf(n);
      if (used.has(name.toLowerCase())) name += `-page-${n}`;
      for (let i = 2, b = name; used.has(name.toLowerCase()); i++) name = `${b}-${i}`;
      used.add(name.toLowerCase());
      first = addLink(blob, name + ext) && (first || $('results').firstChild);
    }
    if (pdf && pdf.length === pages.length && t === token) // un PDF interrompu n'est jamais proposé
      first = addLink(buildPdf(pdf), nameOf(0) + (doc.pages > 1 && pages.length === 1 ? `-page-${cur}` : '') + ext);
  } catch (e) {
    if (t === token) say(e.message === 'MASK'
      ? 'Le fichier n’a pas été créé : ce navigateur modifie les pixels et le masque noir ne peut pas être garanti. Utilisez un autre navigateur.'
      : 'Le fichier n’a pas pu être créé. Fermez d’autres onglets, puis réessayez.');
  } finally {
    if (t === token) { busy(''); if (first) { first.scrollIntoView({ block: 'nearest' }); first.focus({ preventScroll: true }); } }
  }
}

/* ---------- Effacement ---------- */
function dropDocument() {
  closeDoc(doc); doc = null;
  free(base && base.canvas); base = null; free(small); small = null; free($('view'));
  zones = new Map(); names = new Map(); turns = new Map(); clearResults(); endDrag();
  $('marks').replaceChildren(); $('name').value = ''; $('docName').textContent = '';
  $('withMask').checked = $('withMark').checked = true;
}
function wipe() {
  token++; dropDocument(); assets = null; say(''); busy('');
  document.querySelector('input[name=mode][value=black]').checked = true;
  document.querySelector('input[name=format][value=jpeg]').checked = true;
  for (const k of ['text', 'size', 'angle', 'transp', 'strength']) $(k).value = DEFAULTS[k];
  $('file').value = $('pw').value = ''; zoom = 1; labels(); setPan(false);
  $('viewer').hidden = $('steps').hidden = $('docName').hidden = true;
  $('main').classList.add('empty');
  $('pick').textContent = 'Choisir un fichier'; $('pick').classList.add('primary');
}

/* ---------- Commandes ---------- */
function labels() {
  $('sizeOut').textContent = Math.round($('size').value / DEFAULTS.size * 100) + ' %';
  $('angleOut').textContent = $('angle').value + '°';
  $('transpOut').textContent = $('transp').value + ' %';
  $('strengthOut').textContent = $('strength').value + ' sur 10';
  const f = format(), many = doc && doc.pages > 1;
  $('ext').textContent = EXT[f];
  $('make').textContent = f === 'pdf' ? 'Créer le PDF' : many ? 'Créer l’image de cette page' : 'Créer l’image';
  $('makeAll').textContent = f === 'pdf' ? 'Créer un PDF de cette page seulement' : 'Créer une image pour chaque page';
  $('nameLabel').textContent = many && f !== 'pdf' ? 'Nom du fichier de cette page' : 'Nom du fichier';
  $('t4text').textContent = f === 'pdf' ? 'Créer le PDF' : 'Créer l’image';
  if (doc) $('name').value = nameOf(nameKey());
}
for (const id of ['text', 'size', 'angle', 'transp', 'strength']) $(id).addEventListener('input', () => {
  if (id === 'text') $('withMark').checked = true;
  labels(); changed();
});
for (const id of ['withMark', 'withMask']) $(id).addEventListener('change', () => { refreshZones(); changed(); });
document.querySelectorAll('input[name=mode]').forEach(i => i.addEventListener('change', refreshZones));
document.querySelectorAll('input[name=format]').forEach(i => i.addEventListener('change', () => { labels(); changed(); }));
$('name').addEventListener('input', () => { const v = clean($('name').value); if (v) names.set(nameKey(), v); else names.delete(nameKey()); if (urls.length) changed(); });
$('name').addEventListener('blur', () => { if (doc) $('name').value = nameOf(nameKey()); });
$('pick').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', e => load(e.target.files[0]));
$('prev').addEventListener('click', () => goTo(cur - 1));
$('next').addEventListener('click', () => goTo(cur + 1));
$('zoomIn').addEventListener('click', () => setZoom(zoom + (zoom < 2 ? 0.5 : 1)));
$('zoomOut').addEventListener('click', () => setZoom(zoom - (zoom <= 2 ? 0.5 : 1)));
$('pan').addEventListener('click', () => setPan(!panning));
$('undo').addEventListener('click', () => { zones.set(cur, zonesOf(cur).slice(0, -1)); refreshZones(); changed(); });
$('clear').addEventListener('click', () => { zones.delete(cur); refreshZones(); changed(); });
const all = () => Array.from({ length: doc.pages }, (_, i) => i + 1);
$('make').addEventListener('click', () => run(format() === 'pdf' ? all() : [cur]));
$('makeAll').addEventListener('click', () => run(format() === 'pdf' ? [cur] : all()));
$('turn').addEventListener('click', rotate);
$('stop').addEventListener('click', () => { stopAsked = true; $('busyText').textContent = 'Arrêt…'; });
$('wipe').addEventListener('click', () => $('wipeDialog').showModal());
$('wipeNo').addEventListener('click', () => $('wipeDialog').close());
$('wipeYes').addEventListener('click', () => { $('wipeDialog').close(); wipe(); $('pick').focus(); window.scrollTo(0, 0); });
$('message').addEventListener('click', () => say(''));
for (const t of ['dragenter', 'dragover']) window.addEventListener(t, e => { e.preventDefault(); $('step1').classList.add('drop'); });
window.addEventListener('dragleave', e => { if (!e.relatedTarget) $('step1').classList.remove('drop'); });
window.addEventListener('drop', e => { e.preventDefault(); $('step1').classList.remove('drop'); if ($('busy').hidden && !document.querySelector('dialog[open]')) load(e.dataTransfer.files[0]); });
new ResizeObserver(() => { if (base && !drag) layout(); }).observe($('stage'));
window.addEventListener('pagehide', wipe);

/* ---------- Contrôles au démarrage ---------- */
$('frameNote').hidden = window.top === window.self;
(function () { // le navigateur restitue-t-il fidèlement les pixels ?
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const x = c.getContext('2d', { willReadFrequently: true }), im = x.createImageData(32, 32);
  for (let i = 0; i < im.data.length; i++) im.data[i] = i % 4 === 3 ? 255 : (i * 37) % 256;
  x.putImageData(im, 0, 0);
  const back = x.getImageData(0, 0, 32, 32).data;
  $('canvasNote').hidden = im.data.every((v, i) => v === back[i]);
  free(c);
})();
wipe();
})();
