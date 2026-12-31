// Tests de bout en bout dans Chromium, Firefox et WebKit, documents fictifs uniquement.
// Usage : node tests/test.mjs [navigateur] ; URL_TEST=http://... pour viser le conteneur.
import * as pw from 'playwright';
import { mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
const F = resolve('tests/fixtures') + '/', only = process.argv[2];
const target = process.env.URL_TEST || 'file://' + resolve('Filigrane-local.html');
let bad = 0;
const ok = (c, m) => { if (!c) bad++; console.log(`  ${c ? 'OK   ' : 'ÉCHEC'} ${m}`); };
const py = (...a) => { const r = spawnSync('python3', ['tests/check.py', ...a], { encoding: 'utf8' }); return { ok: r.status === 0, out: (r.stdout + r.stderr).trim() }; };

for (const name of ['chromium', 'firefox', 'webkit']) {
  if (only && only !== name) continue;
  const out = resolve('tests/out', name); rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
  const br = await pw[name].launch(); console.log(`\n== ${name} ${br.version()} - ${target}`);
  const ctx = await br.newContext({ acceptDownloads: true, viewport: { width: 1400, height: 950 } });
  const page = await ctx.newPage(), reqs = [], errs = [];
  page.on('request', r => reqs.push(r.url())); page.on('pageerror', e => errs.push(String(e))); page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await page.goto(target);
  if (target.startsWith('http')) await ctx.setOffline(true);
  const idle = () => page.waitForFunction(() => document.getElementById('busy').hidden, null, { timeout: 120000 });
  const load = async f => { await page.setInputFiles('#file', F + f); await page.waitForTimeout(80); await idle(); await page.waitForTimeout(150); };
  const info = () => page.textContent('#info'), msg = async () => (await page.isVisible('#message')) ? page.textContent('#message') : '';
  const draw = async (x1, y1, x2, y2) => { const b = await page.locator('#view').boundingBox(); await page.mouse.move(b.x + b.width * x1, b.y + b.height * y1); await page.mouse.down(); await page.mouse.move(b.x + b.width * (x1 + x2) / 2, b.y + b.height * y2, { steps: 3 }); await page.mouse.move(b.x + b.width * x2, b.y + b.height * y2); await page.mouse.up(); await page.waitForTimeout(60); };
  const save = async (i, as) => { const [d] = await Promise.all([page.waitForEvent('download'), page.locator('#results a').nth(i).click()]); await d.saveAs(`${out}/${as}`); const l = await page.locator('#results a').nth(i).getAttribute('download'); if (d.suggestedFilename().replace(/_/g, ' ') !== l) return 'écart : ' + d.suggestedFilename(); return l; }; // WebKit x64 sous Linux remplace les espaces par _
  const make = async (btn = '#make') => { await page.click(btn); await page.waitForTimeout(80); await idle(); };
  const set = (id, v) => page.locator(id).evaluate((e, v) => { e.value = v; e.dispatchEvent(new Event('input')); }, v);

  // PDF multipage
  await load('Contrat été.pdf');
  ok((await page.textContent('#pageLabel')) === 'Page 1 sur 3', 'PDF de 3 pages ouvert');
  ok(/2.480 × 3.50[78] pixels \(300 ppp\)/.test(await info()), 'page A4 à 300 ppp : ' + await info());
  await page.check('input[value=png]');
  await make(); await save(0, 'p1-nu.png');
  await page.fill('#text', 'COPIE FICTIVE - été');
  await draw(0.08, 0.33, 0.75, 0.38);                       // secret de la page 1, noir
  await page.check('input[value=blur]'); await draw(0.08, 0.13, 0.9, 0.17); // nom, flou
  ok((await page.textContent('#zoneCount')).startsWith('2 zones'), '2 zones sur la page 1');
  await page.click('#next'); await page.waitForTimeout(80); await idle();
  ok((await page.textContent('#zoneCount')).startsWith('Aucune'), 'page 2 : zones indépendantes');
  ok(/3.50[78] × 2.480/.test(await info()), 'page 2 en paysage');
  await page.check('input[value=black]'); await draw(0.05, 0.46, 0.6, 0.55); await draw(0.7, 0.7, 0.9, 0.9);
  await page.click('#undo'); ok((await page.textContent('#zoneCount')).startsWith('1 zone '), 'annulation de la dernière zone');
  await page.click('#prev'); await page.waitForTimeout(80); await idle();
  ok((await page.textContent('#zoneCount')).startsWith('2 zones'), 'page 1 : zones conservées');
  await page.waitForTimeout(200); { const n = errs.length; await page.screenshot({ path: `${out}/ecran.png` }); await page.waitForTimeout(100); errs.length = n; } // la capture injecte elle-même un style (WebKit)
  await make('#makeAll');
  ok(await page.locator('#results a').count() === 3, '3 liens, un par page');
  ok((await page.locator('#results a').first().textContent()).includes('Contrat été-page-1-filigrane.png'), 'le lien affiche le nom du fichier');
  const n1 = await save(0, 'p1.png'); await save(1, 'p2.png'); await save(2, 'p3.png');
  ok(n1 === 'Contrat été-page-1-filigrane.png', 'nom enregistré : ' + n1);
  await page.uncheck('#withMark'); ok(await page.locator('#results a').count() === 0, 'une modification retire les anciennes images');
  await make(); await save(0, 'p1-masque-seul.png');
  await page.uncheck('#withMask'); ok(await page.isVisible('#noMaskNote'), 'alerte si les masques sont exclus');
  await make(); await save(0, 'p1-sans-rien.png');
  await page.check('#withMask'); await page.check('#withMark'); await page.check('input[value=jpeg]'); await page.fill('#name', 'Mon/nom: choisi'); await make();
  ok((await save(0, 'p1.jpg')) === 'Mon nom choisi.jpg', 'nom personnalisé et nettoyé');
  let r = py('pdf', out); ok(r.ok, 'contrôle des pixels et du contenu\n' + r.out.replace(/^/gm, '          '));

  // Rotation et PDF aplati
  await page.check('input[value=png]'); await page.uncheck('#withMark'); await make(); await save(0, 'droit.png');
  await page.click('#turn'); await page.waitForTimeout(80); await idle();
  ok(/3.50[78] × 2.480/.test(await info()), 'page tournée'); ok((await page.textContent('#zoneCount')).startsWith('2 zones'), 'zones conservées après rotation');
  await make(); await save(0, 'tourne.png');
  await page.click('#next'); await page.waitForTimeout(80); await idle(); await page.click('#prev'); await page.waitForTimeout(80); await idle();
  ok(/3.50[78] × 2.480/.test(await info()), 'rotation conservée en changeant de page');
  await page.check('#withMark'); await page.check('input[value=pdf]');
  ok((await page.inputValue('#name')) === 'Contrat été-filigrane', 'nom du PDF : ' + await page.inputValue('#name'));
  await make('#makeAll'); ok((await save(0, 'une.pdf')) === 'Contrat été-filigrane-page-1.pdf', 'PDF de la page seule');
  await make(); ok(await page.locator('#results a').count() === 1, 'un seul fichier PDF'); await save(0, 'tout.pdf');
  r = py('pdfout', out); ok(r.ok, 'contrôle du PDF et de la rotation\n' + r.out.replace(/^/gm, '          '));
  await page.check('input[value=png]');

  // Images
  await page.check('input[value=png]');
  await load('photo.jpg'); ok(/4.000 × 3.000/.test(await info()), 'JPEG : ' + await info());
  await page.fill('#text', ''); await draw(0.08, 0.48, 0.5, 0.56); await make(); await save(0, 'photo.png');
  await page.check('input[value=jpeg]'); await make(); await save(0, 'photo.jpg');
  await load('photo-tournee.jpg'); ok(/3.000 × 4.000/.test(await info()), 'JPEG tourné (EXIF) redressé'); await make(); await save(0, 'tournee.jpg');
  await page.check('input[value=png]'); await load('carte.png'); ok(/1.501 × 997/.test(await info()), 'PNG : taille conservée'); await make(); await save(0, 'carte.png');
  for (const n of [1, 2]) { await load(`IMG_000${n}.HEIC`); ok(!(await msg()), `photo HEIC ${n} ouverte : ` + await info()); await make(); await save(0, `heic-${n}.png`); }
  await page.check('input[value=pdf]'); await make(); await save(0, 'photo.pdf'); await page.check('input[value=png]');
  r = py('heic', out); ok(r.ok, 'contrôle des photos HEIC\n' + r.out.replace(/^/gm, '          '));
  await load('carte.png');
  // Flou : intensités
  await page.check('input[value=blur]'); await draw(0.03, 0.45, 0.95, 0.65);
  for (const v of [1, 10]) { await set('#strength', v); await make(); await save(0, `flou-${v}.png`); }
  r = py('img', out); ok(r.ok, 'contrôle des images\n' + r.out.replace(/^/gm, '          '));

  // Cas particuliers
  for (const [f, m] of [['jpeg2000.pdf', 'deux'], ['telecopie.pdf', 'fax'], ['japonais.pdf', 'texte']]) { await load(f); await make(); await save(0, f + '.png'); r = py(m, `${out}/${f}.png`); ok(r.ok, `${f} ${r.out}`); }
  await load('A0.pdf'); ok(/ppp/.test(await info()), 'page A0 : ' + await info() + ' | ' + await msg());
  await load('faux.pdf'); ok(/ne peut pas être ouvert/.test(await msg()), 'faux PDF refusé'); await load('abime.pdf'); ok(/abîmé/.test(await msg()), 'PDF abîmé signalé');
  page.setInputFiles('#file', F + 'protege.pdf'); await page.waitForSelector('#pwDialog[open]'); await page.fill('#pw', 'faux'); await page.click('#pwYes');
  await page.waitForFunction(() => /ne convient pas/.test(document.getElementById('pwText').textContent)); await page.waitForSelector('#pwDialog[open]'); await page.fill('#pw', 'sesame'); await page.click('#pwYes'); await page.waitForTimeout(300); await idle();
  ok((await page.textContent('#docName')) === 'protege.pdf', 'PDF protégé ouvert avec son mot de passe');
  await load('long.pdf'); const t0 = Date.now(); await make('#makeAll'); ok(await page.locator('#results a').count() === 40, `40 pages exportées en ${((Date.now() - t0) / 1000).toFixed(0)} s`);

  // Effacement et confidentialité
  await page.fill('#text', 'abc'); await page.click('#wipe'); await page.click('#wipeYes');
  const st = await page.evaluate(async () => ({ steps: document.getElementById('steps').hidden, text: document.getElementById('text').value, name: document.getElementById('name').value, doc: document.getElementById('docName').textContent, cv: document.getElementById('view').width, links: document.querySelectorAll('a[href]').length, cookie: (() => { try { return document.cookie; } catch { return ''; } })(), ls: (() => { try { return localStorage.length + sessionStorage.length; } catch { return 0; } })(), idb: await (async () => { try { return (await indexedDB.databases()).length; } catch { return 0; } })() }));
  ok(st.steps && !st.text && !st.name && !st.doc && !st.cv && !st.links, 'tout est effacé'); ok(!st.cookie && !st.ls && !st.idb, 'ni cookie, ni stockage');
  await page.waitForTimeout(1000); ok(page.workers().length === 0, 'moteur PDF arrêté');
  const ext = reqs.filter(u => !/^(blob|data):/.test(u) && u !== target); ok(!ext.length, `aucune requête réseau (${reqs.length} accès internes) ${ext}`);
  ok(!errs.length, 'aucune erreur ni violation de sécurité ' + errs.slice(0, 4).join(' | '));
  // Contre-épreuve : la règle de sécurité bloque-t-elle vraiment ?
  const blocked = await page.evaluate(async () => { const seen = []; document.addEventListener('securitypolicyviolation', e => seen.push(e.effectiveDirective)); const u = 'https://exemple.invalid/x'; let f = false; try { await fetch(u); } catch { f = true; }
    try { const x = new XMLHttpRequest(); x.open('GET', u); x.send(); } catch {} try { new WebSocket('wss://exemple.invalid'); } catch {} try { navigator.sendBeacon(u, 'x'); } catch {} new Image().src = u; const s = document.createElement('script'); s.src = u; document.head.append(s); const i = document.createElement('iframe'); i.src = u; document.body.append(i);
    await new Promise(r => setTimeout(r, 400)); return { f, seen }; });
  ok(blocked.f && blocked.seen.filter(d => d === 'connect-src').length >= 3 && ['img-src', 'script-src-elem', 'frame-src'].every(d => blocked.seen.includes(d)), 'tentatives volontaires bloquées : ' + blocked.seen.join(', '));
  await br.close();
}
console.log(bad ? `\n${bad} ÉCHEC(S)` : '\nTout est OK'); process.exit(bad ? 1 : 0);
