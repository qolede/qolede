// 【追加 0.685】TIFF を PDF に包んで PDFium で描いた画素が、自前のデコーダーの画素と合うかを Edge で確かめる。
//   node tests/regress/tiff-pdf-smoke.mjs <版の HTML>
// 見本は tests/fixtures/tiff-pdf/*.tif。包む関数と自前のデコーダーは tiff-pdf-entry.ts を Vite でその場で束ねて差し込み、
// 描くのは版の HTML の中の PDFium (window.pdfjsLib)。CMYK は色の式が違う (PDFium は Acrobat 寄り) ので差の平均だけ見る。
// あわせて、細い線の図を縮めて描いたときに、線が消えたり濃くなったりしないか (行・列ごとの明るさ) を見る。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { build } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const html = process.argv[2];
if (!html) { console.error('使い方: node tests/regress/tiff-pdf-smoke.mjs <版の HTML>'); process.exit(2); }
const out = await build({
  configFile: false, logLevel: 'silent',
  build: { write: false, minify: false, lib: { entry: path.join(here, 'tiff-pdf-entry.ts'), formats: ['iife'], name: 'QdTiffPdfEntry' } },
});
const code = (Array.isArray(out) ? out[0] : out).output[0].code;
const dir = path.join(here, '..', 'fixtures', 'tiff-pdf');
const names = fs.readdirSync(dir).filter(n => n.endsWith('.tif')).sort();
// 差の許し: 既定は「最大 1」(丸め)。JPEG は復号器が違い、CMYK は色の式が違うので、差の平均だけ見る
const loose = { 'cmyk-lzw.tif': 20, 'rgb-jpeg.tif': 4 };   // 【変更 0.869】CMYK は自前も掛け算の式にしたので 60 から 20 に (この見本で 足し算 25.6 → 掛け算 16.5)
const unwrappable = new Set(['gray16-le-deflate.tif', 'rgb-planar.tif', 'rgba-lzw.tif', 'g4-huge.tif']);   // g4-huge は既定の上限 (1.2 億画素) では包まない (0.687 から窓・縮小画像だけ上げる)
// 自前は BigTIFF を断るので、同じ絵の普通の TIFF を自前で展開して比べる
const reference = { 'rgb-bigtiff.tif': 'rgb-lzw.tif' };

const browser = await chromium.launch({ ...(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER } : { channel: 'msedge' }), headless: true, args: ['--enable-features=WebAssemblyUnlimitedSyncCompilation'] });   // 【修正】計算の部品が 8 MB を超え、この指定が無いと画面の側で同期に起こせない
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(String(e)));
await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
await page.waitForFunction(() => window.pdfjsLib);
await page.addScriptTag({ content: code });
// 【修正】この束は画面とは別なので、計算の部品を渡す (渡さないと全部「包めない」になった)
await page.evaluate(b => window.QdTiffPdfTest.provide(b), fs.readFileSync(path.join(here, '..', '..', 'src', 'vendor', 'kernels', 'kernels.wasm.b64.txt'), 'utf8').replace(/\s+/g, ''));

await page.evaluate(() => {
  const T = window.QdTiffPdfTest;
  window.__render = async (pdf, w, h) => {
    const task = window.pdfjsLib.getDocument({ data: pdf });
    try {
      const doc = await task.promise, pg = await doc.getPage(1);
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      const g = cv.getContext('2d');
      await pg.render({ canvasContext: g, viewport: { width: w, height: h } }).promise;
      return g.getImageData(0, 0, w, h).data;
    } finally { await task.destroy(); }
  };
  window.__own = async (buf, i) => T.TiffDecoder.decode(buf.slice(0), i);
  window.__shrink = (rgba, w, h, cw, ch) => {
    const a = document.createElement('canvas'); a.width = w; a.height = h;
    a.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(rgba), w, h), 0, 0);
    const b = document.createElement('canvas'); b.width = cw; b.height = ch;
    const g = b.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(a, 0, 0, cw, ch);
    return g.getImageData(0, 0, cw, ch).data;
  };
});

let ng = 0;
const row = (name, msg, ok) => { if (!ok) ng++; console.log((ok ? '  ok  ' : '  NG  ') + name.padEnd(26) + msg); };
for (const name of names) {
  const b64 = fs.readFileSync(path.join(dir, name)).toString('base64');
  const ref64 = fs.readFileSync(path.join(dir, reference[name] || name)).toString('base64');
  const r = await page.evaluate(async ({ b64, ref64, pages }) => {
    const buf = Uint8Array.from(atob(b64), c => c.charCodeAt(0)).buffer;
    const ref = Uint8Array.from(atob(ref64), c => c.charCodeAt(0)).buffer;
    const res = [];
    for (let p = 0; p < pages; p++) {
      const w = window.QdTiffPdfTest.wrapTiffPage(buf, p, { orient: true });
      if (!w) { res.push(null); continue; }
      const t0 = performance.now();
      const a = await window.__render(w.pdf, w.width, w.height);
      const ms = performance.now() - t0;
      const o = await window.__own(ref, p);
      let max = 0, sum = 0;
      for (let i = 0; i < a.length; i += 4) for (let c = 0; c < 3; c++) {
        const d = Math.abs(a[i + c] - o.rgba[i + c]); sum += d; if (d > max) max = d;
      }
      res.push({ max, mean: sum / (a.length / 4 * 3), ms });
    }
    return res;
  }, { b64, ref64, pages: name === 'pages3.tif' ? 3 : 1 });
  r.forEach((x, p) => {
    const label = name + (r.length > 1 ? '#' + p : '');
    if (!x) { row(label, '包めない (自前に落とす)', unwrappable.has(name)); return; }
    if (unwrappable.has(name)) { row(label, '包めないはずが包めた', false); return; }
    const tol = loose[name];
    const ok = tol ? x.mean <= tol : x.max <= 1;
    row(label, '差の最大 ' + x.max + '・平均 ' + x.mean.toFixed(2) + (tol ? ' (平均の許し ' + tol + ')' : '') + '・' + x.ms.toFixed(0) + ' ms', ok);
  });
}

// ---- 【追加 0.686】主表示の BMP: 自前の展開を BMP にして <img> で出した画素が、展開した画素と同じか -------------------
for (const name of names) {
  const b64 = fs.readFileSync(path.join(dir, name)).toString('base64');
  const r = await page.evaluate(async (b64) => {
    const T = window.QdTiffPdfTest, buf = Uint8Array.from(atob(b64), c => c.charCodeAt(0)).buffer;
    let o;
    try { o = await T.TiffDecoder.decode(buf, 0); } catch { return { skip: '自前で展開できない' }; }
    const bits = T.bmpBitsFor(o.info);
    if (!bits) return { skip: 'PNG のまま' };
    const url = URL.createObjectURL(new Blob([T.rgbaToBmp(o.rgba, o.width, o.height, bits)], { type: 'image/bmp' }));
    try {
      const im = new Image(); im.src = url; await im.decode();
      if (im.naturalWidth !== o.width || im.naturalHeight !== o.height) return { bits, max: 999 };
      const c = document.createElement('canvas'); c.width = o.width; c.height = o.height;
      const g = c.getContext('2d'); g.drawImage(im, 0, 0);
      const d = g.getImageData(0, 0, o.width, o.height).data;
      let max = 0;
      for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) {
        const want = bits === 1 ? (o.rgba[i] & 128 ? 255 : 0) : bits === 8 ? o.rgba[i] : o.rgba[i + k];
        max = Math.max(max, Math.abs(d[i + k] - want));
      }
      return { bits, max };
    } finally { URL.revokeObjectURL(url); }
  }, b64);
  if (r.skip) continue;
  row('BMP ' + name, r.bits + ' ビット・差の最大 ' + r.max, r.max === 0);
}

// ---- 縮めて描く: 細い線が消えないか (本体の formats/image/tiff-queue と同じく pdfRenderScale の倍率で描いてから、キャンバスで縮める) ----
// 比べる相手は、自前で原寸に展開して面積の平均で縮めたもの。行ごと・列ごとの明るさの平均の差の最大と、全体の濃さの比を見る。
// 「そのまま」は pdfRenderScale を使わずに目標の倍率で直に描いたもの (参考に出す。1 行ストリップでは線が消え、濃さが 89% まで落ちた)。
// 許しは、差の最大 45 (1 画素の線が縮めた先のどの行に落ちるかの違いで、1 枚のストリップでも 41 まで出る) と、濃さ 93〜108%。
for (const name of ['g4-lines.tif', 'rgb-lines.tif', 'rgb-lines-rows1.tif']) {
  const b64 = fs.readFileSync(path.join(dir, name)).toString('base64');
  const rs = await page.evaluate(async ({ b64 }) => {
    const buf = Uint8Array.from(atob(b64), c => c.charCodeAt(0)).buffer;
    const T = window.QdTiffPdfTest, w = T.wrapTiffPage(buf, 0), own = await window.__own(buf, 0);
    const W = w.width, H = w.height, res = [];
    // 行・列ごとの濃さを 3 本ずつまとめて比べる (1 画素の線が 1 行に濃く入るか 2 行に薄く分かれるかの違いは数えない)
    const stats = (a, b, cw, ch) => {
      const rowsA = new Float64Array(ch), rowsB = new Float64Array(ch), colsA = new Float64Array(cw), colsB = new Float64Array(cw);
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
        const i = (y * cw + x) * 4, da = 765 - a[i] - a[i + 1] - a[i + 2], db = 765 - b[i] - b[i + 1] - b[i + 2];
        rowsA[y] += da; rowsB[y] += db; colsA[x] += da; colsB[x] += db;
      }
      const worstOf = (A, B, n) => {
        let w = 0;
        for (let k = 0; k + 3 <= A.length; k++) w = Math.max(w, Math.abs(A[k] + A[k + 1] + A[k + 2] - B[k] - B[k + 1] - B[k + 2]) / (n * 9));
        return w;
      };
      const ia = rowsA.reduce((p, v) => p + v, 0), ib = rowsB.reduce((p, v) => p + v, 0);
      return { worst: Math.max(worstOf(rowsA, rowsB, cw), worstOf(colsA, colsB, ch)), ink: ib ? ia / ib : 1 };
    };
    // 【修正】比べる相手は面積の平均で縮めて作る。キャンバスの縮小はブラウザーや描画の仕組みで画素が変わり、
    // それを相手にすると ×0.5 の差が 41 前後から 45.9 になって許しを超えた
    const areaShrink = (rgba, w, h, cw, ch) => {
      const o = new Uint8ClampedArray(cw * ch * 4), kx = w / cw, ky = h / ch;
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
        const sum = [0, 0, 0];
        let area = 0;
        for (let v = Math.floor(y * ky); v < Math.min(h, (y + 1) * ky); v++) {
          const hy = Math.min(v + 1, (y + 1) * ky) - Math.max(v, y * ky);
          for (let u = Math.floor(x * kx); u < Math.min(w, (x + 1) * kx); u++) {
            const a = hy * (Math.min(u + 1, (x + 1) * kx) - Math.max(u, x * kx)), i = (v * w + u) * 4;
            area += a;
            for (let c = 0; c < 3; c++) sum[c] += rgba[i + c] * a;
          }
        }
        const j = (y * cw + x) * 4;
        for (let c = 0; c < 3; c++) o[j + c] = sum[c] / area;
        o[j + 3] = 255;
      }
      return o;
    };
    for (const scale of [0.5, 0.21, 0.1, 0.05]) {
      const cw = Math.round(W * scale), ch = Math.round(H * scale);
      const ref = areaShrink(own.rgba, W, H, cw, ch);
      const r = T.pdfRenderScale(w, scale);
      const t0 = performance.now();
      const big = await window.__render(w.pdf, Math.round(W * r), Math.round(H * r));
      const a = r === scale ? big : window.__shrink(big, Math.round(W * r), Math.round(H * r), cw, ch);
      const ms = performance.now() - t0;
      const direct = await window.__render(w.pdf, cw, ch);
      res.push({ scale, r, cw, ch, ms, ...stats(a, ref, cw, ch), direct: stats(direct, ref, cw, ch) });
    }
    return res;
  }, { b64 });
  for (const s of rs) {
    row(name.replace('.tif', '') + ' ×' + s.scale, s.cw + '×' + s.ch + ' (×' + s.r.toFixed(2) + ' で描く)・差の最大 ' + s.worst.toFixed(1) + '・濃さ ' + (s.ink * 100).toFixed(0) +
      '%・' + s.ms.toFixed(0) + ' ms / そのまま: 差の最大 ' + s.direct.worst.toFixed(1) + '・濃さ ' + (s.direct.ink * 100).toFixed(0) + '%', s.worst <= 45 && s.ink > 0.93 && s.ink < 1.08);
  }
}

await browser.close();
if (errors.length) { console.log('ページのエラー:\n' + errors.join('\n')); ng++; }
console.log(ng ? ng + ' 件 NG' : 'エラーなし');
process.exit(ng ? 1 : 0);
