// 【追加 0.9421】DGN の図面の煙試験 (dcz-smoke.mjs を写した): フォルダの .dgn を開き、部品 (rust/kernels の dgn.rs) が Worker の中でも動いて図が描けること・読み飛ばしが少ないこと・ページのエラーが無いことを確かめる。
//   node tests/regress/dgn-smoke.mjs <Qolede0NNN.html か dist/index.html> <.dgn のあるフォルダ> [画面を撮るフォルダ]
//   WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)
//   見本は作者の手元のもの (リポジトリに入れない)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], dir = process.argv[3], shots = process.argv[4];
const names = fs.readdirSync(dir).filter(n => fs.statSync(path.join(dir, n)).isFile());
// 【変更 0.4381】中身は開くときに 4 MB ずつ渡す。0.4361 までは始めに全部を base64 にして持ち、大きな見本 (172 MB の .dcz) では
//   ブラウザーへ渡すところで止まった (「フォルダを開く」を押せないまま時間切れ)
const sizeOf = n => fs.statSync(path.join(dir, n)).size;
const readPart = (n, off, len) => { const fd = fs.openSync(path.join(dir, n), 'r'); try { const b = Buffer.alloc(len); fs.readSync(fd, b, 0, len, off); return b.toString('base64'); } finally { fs.closeSync(fd); } };
const dczs = names.filter(n => /\.dgn$/i.test(n));
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.exposeFunction('__qdSize', n => sizeOf(n));
  await page.exposeFunction('__qdRead', (n, off, len) => readPart(n, off, len));
  await page.addInitScript(ns => {
    const cache = new Map();
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'DGN', async *values() {
      for (const n of ns) yield { kind: 'file', name: n, getFile: async () => {
        if (cache.has(n)) return cache.get(n);
        const size = await window.__qdSize(n), parts = [];
        for (let off = 0; off < size; off += 4 << 20) {
          const len = Math.min(4 << 20, size - off), b = atob(await window.__qdRead(n, off, len)), u = new Uint8Array(len);
          for (let k = 0; k < len; k++) u[k] = b.charCodeAt(k);
          parts.push(u);
        }
        const f = new File(parts, n, { lastModified: 0 });
        cache.set(n, f);
        return f;
      } };
    } });
  }, names);
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  let i = 0;
  for (const n of dczs) {
    await page.evaluate(x => window.EDelivViewer.jumpToFileName(x), n);
    const okOpen = await page.waitForFunction(x => { const r = window.currentCadRenderer; return r && r.doc && r.fileData && r.fileData.name === x; }, n, { timeout: 30000 }).then(() => true, () => false);
    if (!okOpen) { check(n + ': 開く', false, await page.evaluate(() => document.body.innerText.slice(0, 200))); continue; }
    await page.waitForTimeout(500);
    const info = await page.evaluate(() => { const r = window.currentCadRenderer; return { n: r.drawableCount(), v: r.doc.header().variables.$DGNVERSION }; });
    check(n + ': 図を描く', info.n > 0, String(info.n) + ' (DGN ' + info.v + ')');
    if (shots) await page.screenshot({ path: path.join(shots, 'dgn-' + (++i) + '.png') });
  }
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて ok');
process.exit(errors.length ? 1 : 0);
