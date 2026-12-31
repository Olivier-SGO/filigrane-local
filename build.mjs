// Assemble Filigrane-local.html : un seul fichier, sans dépendance externe.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { readFileSync as read, readdirSync, writeFileSync } from 'node:fs';
const P = 'node_modules/pdfjs-dist/', txt = f => read(f, 'utf8');
const { version } = JSON.parse(txt('package.json'));
const pdfVersion = JSON.parse(txt(P + 'package.json')).version;

const bundle = async (file, name) => (await build({
  entryPoints: [file], bundle: true, write: false, format: 'iife', globalName: name,
  minify: true, charset: 'ascii', legalComments: 'inline', platform: 'browser', target: 'es2022', logOverride: { 'empty-import-meta': 'silent' }
})).outputFiles[0].text;
const pdfMain = await bundle(P + 'legacy/build/pdf.min.mjs', 'pdfjsLib');
const worker = await bundle(P + 'legacy/build/pdf.worker.min.mjs');

const assets = {};
const add = (dir, re) => { for (const f of readdirSync(P + dir).sort()) if (re.test(f)) assets[f] = read(`${P}${dir}/${f}`).toString('base64'); };
add('cmaps', /\.bcmap$/); add('standard_fonts', /\.(pfb|ttf)$/); add('wasm', /^(openjpeg|jbig2)\.wasm$/);

const head = t => `\n\n${'='.repeat(70)}\n${t}\n${'='.repeat(70)}\n\n`;
const licenses = 'Filigrane-local : licence MIT.\nLes composants suivants sont intégrés à ce fichier.' +
  head(`PDF.js ${pdfVersion} (Mozilla) - Apache License 2.0`) + txt(P + 'LICENSE') +
  head('core-js (inclus dans PDF.js) - MIT') + txt('src/LICENSE_COREJS') +
  head('Tables de caractères CMap (Adobe)') + txt(P + 'cmaps/LICENSE') +
  head('Polices Foxit') + txt(P + 'standard_fonts/LICENSE_FOXIT') +
  head('Polices Liberation') + txt(P + 'standard_fonts/LICENSE_LIBERATION') +
  head('Décodeur OpenJPEG') + txt(P + 'wasm/LICENSE_PDFJS_OPENJPEG') + '\n' + txt(P + 'wasm/LICENSE_OPENJPEG') +
  head('Décodeur JBIG2 (PDFium)') + txt(P + 'wasm/LICENSE_PDFJS_JBIG2') + '\n' + txt(P + 'wasm/LICENSE_JBIG2');
writeFileSync('LICENCES-TIERCES.txt', licenses);

for (const [n, s] of Object.entries({ worker, pdfMain })) if (/<\/script|<!--/i.test(s)) throw new Error('Séquence interdite dans ' + n);
const css = txt('src/style.css'), app = txt('src/app.js');
const sha = s => `'sha256-${createHash('sha256').update(s).digest('base64')}'`;
export const csp = [
  "default-src 'none'", `script-src ${sha(pdfMain)} ${sha(app)} 'wasm-unsafe-eval'`, 'worker-src blob:',
  `style-src ${sha(css)}`, 'img-src blob: data:', "font-src data:", "connect-src 'none'", "form-action 'none'", "base-uri 'none'"
].join('; ');
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const icon = 'data:image/svg+xml;base64,' + read('src/icon.svg').toString('base64');
const V = { CSP: csp, VERSION: version, PDFJS: pdfVersion, ICON: icon, CSS: css, LICENSES: esc(licenses), ASSETS: JSON.stringify(assets), WORKER: worker, PDFMAIN: pdfMain, APP: app };
const html = txt('src/index.html').replace(/%%([A-Z]+)%%/g, (_, k) => { if (!(k in V)) throw new Error(k); return V[k]; });
writeFileSync('Filigrane-local.html', html);
console.log(`Filigrane-local.html ${(Buffer.byteLength(html) / 1e6).toFixed(2)} Mo`);
