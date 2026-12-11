// 【追加 0.736】JPEG XL・JPEG XR の煙試験 (Edge): 見本を開いて、主表示と縮小画像が同梱の部品で出ること、
// 起動時と別の形式では wasm を読まないこと、壊れたもの・偽装したものは理由を出すこと、TIFF を取り違えないことを確かめる。
//   node tests/regress/jxl-jxr-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ] [大きい見本のフォルダ (*.jxl・*.jxr を足す)]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], shots = process.argv[3], extra = process.argv[4];
const fx = path.join(import.meta.dirname, '..', 'fixtures');
const rd = (...p) => fs.readFileSync(path.join(fx, ...p));
const files = [
  ['lossless.jxl', rd('jxl-jxr', 'lossless.jxl')],
  ['lossy.jxl', rd('jxl-jxr', 'lossy.jxl')],
  ['rgba.jxl', rd('jxl-jxr', 'rgba.jxl')],
  ['gray16.jxl', rd('jxl-jxr', 'gray16.jxl')],
  ['rgb8.jxr', rd('jxl-jxr', 'rgb8.jxr')],
  ['rgba8.wdp', rd('jxl-jxr', 'rgba8.jxr')],
  ['gray16.hdp', rd('jxl-jxr', 'gray16.jxr')],
  ['cmyk8.jxr', rd('jxl-jxr', 'cmyk8.jxr')],
  ['rgb-float.jxr', rd('jxl-jxr', 'rgb-float.jxr')],
  ['jxr-named.tif', rd('jxl-jxr', 'rgb8.jxr')],            // 拡張子は TIFF、中身は JPEG XR
  ['plain.tif', rd('tiff-pdf', 'cmyk-lzw.tif')],           // ふつうの TIFF (取り違えない)
  ['g4.tif', rd('tiff-pdf', 'g4.tif')],
  ['fake.jxr', Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])],   // 中身は PNG の頭
  ['fake.jxl', Buffer.from('これは JPEG XL ではない')],
  ['broken.jxl', rd('jxl-jxr', 'lossy.jxl').subarray(0, 40)],
  ['broken.jxr', Buffer.concat([rd('jxl-jxr', 'rgb8.jxr').subarray(0, 300), Buffer.alloc(200, 0x5A)])],
  ['plain.txt', Buffer.from('文字')],
];
if (extra) for (const f of fs.readdirSync(extra).sort()) if (/\.(jxl|jxr)$/i.test(f)) files.push([f, fs.readFileSync(path.join(extra, f))]);
const names = files.map(f => f[0]);
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
let ng = 0;
const check = (label, ok, detail = '') => { console.log((ok ? '  ok  ' : '  NG  ') + label + (detail ? '  ' + detail : '')); if (!ok) ng++; };
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  page.on('console', m => { if (m.type() === 'error' && !/サムネイル生成エラー/.test(m.text())) check('コンソールのエラー', false, m.text().slice(0, 200)); });
  await page.exposeFunction('__qdRead', i => files[i][1].toString('base64'));
  // 【追加 0.1018】Chrome 155 から JPEG XL をブラウザが出すので、自前の部品を確かめるために「画像は常に自前で表示する」をオンにする
  await page.addInitScript(names => {
    try { localStorage.setItem('edeliv-viewer-img-self', '1'); } catch (e) { /* 保存できない所では、ブラウザの道のまま */ }
    window.__wasm = [];
    const inst = WebAssembly.instantiate;
    WebAssembly.instantiate = function (b, i) { if (b && (b.byteLength || b.length)) window.__wasm.push(b.byteLength || b.length); return inst.apply(this, arguments); };
    // 【追加 0.2161】JPEG XL の部品は本体で組み立て (compile) てから Worker に渡す
    const comp = WebAssembly.compile;
    WebAssembly.compile = function (b) { if (b && (b.byteLength || b.length)) window.__wasm.push(b.byteLength || b.length); return comp.apply(this, arguments); };
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'JX', async *values() {
      for (let i = 0; i < names.length; i++) yield { kind: 'file', name: names[i], getFile: async () => {
        const b = atob(await window.__qdRead(i)), u = new Uint8Array(b.length);
        for (let k = 0; k < b.length; k++) u[k] = b.charCodeAt(k);
        return new File([u], names[i], { lastModified: 0 });
      } };
    } });
  }, names);
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  // 【変更 0.1018】JPEG XL の wasm の大きさは docs/wasm.txt の jxl の行から (0.1017 までは @jsquash/jxl の 849240)。JPEG XR は 158910
  const jxlBytes = Number(fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'docs', 'wasm.txt'), 'utf8').split('\n').find(l => l.startsWith('jxl ')).split(' ')[1]);
  const wasmJx = () => page.evaluate(n => window.__wasm.filter(b => b === n || b === 158910).length, jxlBytes);
  check('起動時に JPEG XL・JPEG XR の wasm を読まない', await wasmJx() === 0);
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });

  // 主表示: <img> が出たか、案内が出たかを待つ
  const open = async n => {
    await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), n);
    await page.waitForFunction(() => {
      const u = document.getElementById('view-unsupported'), im = document.getElementById('view-image');
      const shown = el => el && getComputedStyle(el).display !== 'none';
      return (shown(u) && document.getElementById('unsupported-main').textContent) || (shown(im) && im.complete && im.naturalWidth > 0) ||
        !!document.querySelector('#view-native canvas, .tiff-pane canvas');
    }, null, { timeout: 120000 });
    await page.waitForTimeout(200);
    return page.evaluate(() => {
      const u = document.getElementById('view-unsupported'), im = document.getElementById('view-image');
      if (getComputedStyle(u).display !== 'none') return { msg: document.getElementById('unsupported-main').textContent };
      if (!im.naturalWidth) return { other: true };
      const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
      const g = c.getContext('2d'); g.drawImage(im, 0, 0);
      const px = (x, y) => Array.from(g.getImageData(x, y, 1, 1).data);
      return { w: im.naturalWidth, h: im.naturalHeight, src: im.src.slice(0, 5), p00: px(0, 0), p30: px(30, 20), pR: px(c.width - 1, 0) };
    });
  };
  const near = (a, b, t) => a && b && a.every((v, i) => Math.abs(v - b[i]) <= t);
  // 見本の式: R = x * 7、G = y * 9、B = 64 (左上 8×8 は 255)
  const want = (x, y) => [x * 7, y * 9, x < 8 && y < 8 ? 255 : 64, 255];
  for (const [n, tol] of [['lossless.jxl', 1], ['lossy.jxl', 40], ['rgb8.jxr', 0], ['cmyk8.jxr', 1], ['rgb-float.jxr', 8], ['jxr-named.tif', 0]]) {
    const r = await open(n);
    check(n + ' を表示', r.w === 37 && r.h === 29 && near(r.p00, want(0, 0), tol) && near(r.p30, want(30, 20), tol), JSON.stringify(r));
    if (shots && n === 'lossless.jxl') await page.screenshot({ path: path.join(shots, 'jxl.png') });
  }
  check('開いたときに wasm を読む', await wasmJx() === 2, String(await wasmJx()));
  for (const n of ['rgba.jxl', 'rgba8.wdp']) {
    const r = await open(n);
    check(n + ' の透明 (右半分は不透明度 96)', r.w === 37 && r.p00[3] === 255 && r.p30[3] === 96, JSON.stringify(r));
  }
  for (const n of ['gray16.jxl', 'gray16.hdp']) {
    const r = await open(n);
    check(n + ' (16 ビットの灰色)', r.w === 37 && r.p00[0] === r.p00[1] && r.pR[0] > 200, JSON.stringify(r));
  }
  for (const [n, re] of [['fake.jxr', /JPEG XR ファイルを表示できません。ファイルが壊れているか、形式が違うようです \(中身が JPEG XR ではありません/], ['fake.jxl', /JPEG XL ファイルを表示できません。ファイルが壊れているか、形式が違うようです \(中身が JPEG XL ではありません/],   // 【変更 0.848】N5 で文の言い回しを種類で揃えた
    ['broken.jxl', /JPEG XL ファイルを表示できません。.+/], ['broken.jxr', /JPEG XR ファイルを表示できません。.+|^$/]]) {
    const r = await open(n);
    check(n + ' は理由を出す (または壊れたまま描く)', (r.msg && re.test(r.msg)) || (n === 'broken.jxr' && r.w === 37), JSON.stringify(r));
  }
  const ok = await open('lossless.jxl');
  check('失敗の後も表示できる', ok.w === 37, JSON.stringify(ok));
  for (const n of ['plain.tif', 'g4.tif']) {
    const r = await open(n);
    check(n + ' は TIFF のまま表示', !r.msg, JSON.stringify(r));
  }
  for (const f of names.filter(n => /^big/.test(n))) {
    const t0 = Date.now();
    const r = await open(f);
    check(f + ' (大きい写真)', r.w > 1000 && !r.msg, JSON.stringify({ w: r.w, h: r.h, msg: r.msg, ms: Date.now() - t0 }));
  }
  // 縮小画像 (一覧)
  await page.evaluate(() => window.EDelivViewer.jumpToFileName('JX'));
  await page.waitForTimeout(500);
  await page.evaluate(async () => { const v = document.getElementById('view-folder'); for (let i = 0; i < 20; i++) { v.scrollTop += 400; await new Promise(r => setTimeout(r, 150)); } });
  const thumbs = await page.waitForFunction(names => {
    const out = {};
    for (const el of document.querySelectorAll('#gallery-container .gallery-item, #gallery-container [data-name], #gallery-container figure')) {
      const t = el.textContent || '';
      const n = names.find(n => t.includes(n));
      if (!n) continue;
      const im = el.querySelector('img');
      out[n] = im && im.complete && im.naturalWidth ? im.naturalWidth : (el.querySelector('.gallery-icon') ? 'icon:' + el.querySelector('.gallery-icon').textContent : 0);
    }
    const jx = names.filter(n => /\.(jxl|jxr|wdp|hdp)$/.test(n) && !/^(fake|broken|big)/.test(n));
    return jx.every(n => out[n]) ? out : null;
  }, names, { timeout: 60000 }).then(h => h.jsonValue()).catch(() => null);
  check('縮小画像が出る', !!thumbs && Object.entries(thumbs).filter(([n]) => /\.(jxl|jxr|wdp|hdp)$/.test(n) && !/^(fake|broken)/.test(n)).every(([, v]) => typeof v === 'number' && v > 0), JSON.stringify(thumbs));
  check('壊れた・偽装の縮小画像は印になる', !!thumbs && ['fake.jxr', 'fake.jxl'].every(n => thumbs[n] === undefined || String(thumbs[n]).startsWith('icon:')), JSON.stringify(thumbs && { a: thumbs['fake.jxr'], b: thumbs['fake.jxl'] }));
  if (shots) await page.screenshot({ path: path.join(shots, 'gallery.png') });
} finally {
  await browser.close();
}
console.log(ng ? 'NG ' + ng + ' 件' : 'エラーなし');
process.exit(ng ? 1 : 0);
