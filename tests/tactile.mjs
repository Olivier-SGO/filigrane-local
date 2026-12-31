// Écran tactile de téléphone (Chromium) et protection anti-pistage de Firefox.
import { chromium, firefox } from 'playwright';
import { resolve } from 'node:path';
const u = 'file://' + resolve('Filigrane-local.html'), F = resolve('tests/fixtures') + '/'; let bad = 0;
const ok = (c, m) => { bad += !c; console.log(c ? 'OK   ' : 'ÉCHEC', m); };
{ const b = await chromium.launch(), c = await b.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 }), p = await c.newPage(), cdp = await c.newCDPSession(p);
  await p.goto(u); await p.screenshot({ path: 'tests/out/mobile-1.png' });
  await p.setInputFiles('#file', F + 'photo.jpg'); await p.waitForTimeout(2000); await p.fill('#text', 'Essai fictif');
  const touch = async () => { const r = await p.locator('#view').boundingBox(), P = (x, y) => [{ x: r.x + r.width * x, y: r.y + r.height * y }]; const s0 = await p.evaluate(() => scrollY);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: P(.1, .45) }); for (const k of [.2, .3, .45]) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: P(k, .45 + k / 3) }); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await p.waitForTimeout(200); return (await p.evaluate(() => scrollY)) - s0; };
  const dy = await touch(); ok((await p.textContent('#zoneCount')).startsWith('1 zone '), 'zone tracée au doigt'); ok(dy === 0, 'la page ne défile pas pendant le tracé');
  await p.locator('#text').scrollIntoViewIfNeeded(); await p.waitForTimeout(200); await p.screenshot({ path: 'tests/out/mobile-2.png' });
  ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'pas de défilement horizontal');
  await p.click('#zoomIn'); await p.click('#zoomIn'); ok(await p.isVisible('#pan'), 'bouton de déplacement si agrandi');
  await p.click('#pan'); await touch(); ok((await p.textContent('#zoneCount')).startsWith('1 zone '), 'aucune zone tracée en mode déplacement'); await b.close(); }
{ const b = await firefox.launch({ firefoxUserPrefs: { 'privacy.resistFingerprinting': true } }), p = await b.newPage(); await p.goto(u); ok(await p.isVisible('#canvasNote'), 'Firefox anti-pistage : avertissement affiché');
  await p.setInputFiles('#file', F + 'photo.jpg'); await p.waitForTimeout(3000); console.log('      message :', await p.textContent('#message')); await b.close(); }
process.exit(bad ? 1 : 0);
