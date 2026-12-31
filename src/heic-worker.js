/* Décodage des photos HEIC dans un processus séparé. La variable « libheif » vient du décodeur placé avant ce code. */
self.onmessage = async e => {
  try {
    const lib = await libheif({ wasmBinary: e.data.wasm, print() {}, printErr() {} });
    const list = new lib.HeifDecoder().decode(e.data.bytes);
    const img = list.find(i => i.is_primary && i.is_primary()) || list[0];
    if (!img) throw new Error('vide');
    const w = img.get_width(), h = img.get_height();
    if (w * h > 260e6) throw new Error('CANVAS');
    const out = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
    await new Promise((res, rej) => img.display(out, r => r ? res() : rej(new Error('décodage'))));
    if (e.data.p3) toSrgb(out.data);
    self.postMessage({ w, h, data: out.data }, [out.data.buffer]);
  } catch (err) { self.postMessage({ error: String(err && err.message || err) }); }
};
function toSrgb(d) { // Display P3 -> sRGB, identique dans tous les navigateurs
  const lin = new Float32Array(256), enc = new Uint8Array(4097);
  for (let i = 0; i < 256; i++) { const v = i / 255; lin[i] = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }
  for (let i = 0; i < 4097; i++) { const v = i / 4096; enc[i] = Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)); }
  const e = v => enc[v <= 0 ? 0 : v >= 1 ? 4096 : (v * 4096 + 0.5) | 0];
  for (let i = 0; i < d.length; i += 4) {
    const r = lin[d[i]], g = lin[d[i + 1]], b = lin[d[i + 2]];
    d[i] = e(1.2249401 * r - 0.2249402 * g);
    d[i + 1] = e(-0.0420569 * r + 1.0420571 * g);
    d[i + 2] = e(-0.0196376 * r - 0.0786361 * g + 1.0982735 * b);
  }
}
