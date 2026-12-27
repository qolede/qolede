// 【追加 0.12651】圧縮の方式を増やした TIFF の煙試験: tests/fixtures/tiff-codec の見本をフォルダから開き、画面の <img> の画素を正解 (.rgba) と比べる。
// PNG 圧縮 (ブラウザーが読む) と、本体が JPEG 2000 の部品を TIFF の Worker に渡す所 (formats/image/tiff-queue) まで通して確かめる。
//   python tests/fixtures/tiff-codec-make.py
//   node tests/regress/tiff-codec-smoke.mjs <Qolede0NNN.html か dist/Qolede.html> [見本のフォルダ]
//   WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2];
const dir = process.argv[3] || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/tiff-codec');
const names = ['png-rgb.tif', 'png-gray.tif', 'jp2k-rgb-tiled.tif', 'zstd-rgb.tif', 'lerc-u8-rgb.tif'];
const data = Object.fromEntries(names.map((n) => [n, fs.readFileSync(path.join(dir, n)).toString('base64')]));
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.exposeFunction('__qdRead', n => data[n]);
  await page.addInitScript(ns => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'TIFF', async *values() {
      for (const n of ns) yield { kind: 'file', name: n, getFile: async () => {
        const b = atob(await window.__qdRead(n)), u = new Uint8Array(b.length);
        for (let k = 0; k < b.length; k++) u[k] = b.charCodeAt(k);
        return new File([u], n, { lastModified: 0 });
      } };
    } });
  }, names);
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  for (const n of names) {
    const t0 = Date.now();
    await page.evaluate((n) => window.EDelivViewer.jumpToFileName(n), n);
    // 表示した絵 (200×150 の <img>) を待ち、画素を読む
    const got = await page.waitForFunction(() => {
      // 前のファイルの絵 (同じ大きさ) と取り違えないよう、見た絵の src は覚えておく
      const seen = (window.__qdSeen ||= new Set());
      const im = [...document.querySelectorAll('img')].find((i) => i.complete && i.naturalWidth === 200 && i.naturalHeight === 150 && i.src.startsWith('blob:') && i.offsetParent && !seen.has(i.src));
      if (!im) { const e = document.querySelector('.error-message, .viewer-error'); return e && e.offsetParent ? { err: e.textContent } : null; }
      const cv = document.createElement('canvas'); cv.width = 200; cv.height = 150;
      const g = cv.getContext('2d'); g.drawImage(im, 0, 0);
      seen.add(im.src);
      return { px: Array.from(g.getImageData(0, 0, 200, 150).data) };
    }, null, { timeout: 30000 }).then((h) => h.jsonValue()).catch((e) => ({ err: String(e).slice(0, 200) }));
    if (got.err) { check(n, false, got.err); continue; }
    const ref = fs.readFileSync(path.join(dir, n.replace('.tif', '.rgba')));
    let max = 0;
    for (let i = 0; i < ref.length; i++) max = Math.max(max, Math.abs(got.px[i] - ref[i]));
    check(n, max === 0, '差の最大 ' + max + '・' + (Date.now() - t0) + ' ms');
  }
} finally {
  await browser.close();
}
console.log(errors.length ? errors.length + ' 件 NG' : 'すべて ok');
process.exit(errors.length ? 1 : 0);
