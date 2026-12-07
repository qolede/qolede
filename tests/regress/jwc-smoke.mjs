// DOS 版 Jw_cad の図面 (.jwc) の煙試験 (【追加 0.1411】ezjww を上げたときに使う。【変更 0.1481】JWC の読み取りを TypeScript に移したので、それを直したときに使う): フォルダの .jwc を開き、図が描けること・ページのエラーが無いことを確かめる。
// 読めない見本は、画面に出た理由を出して NG にする (今の見本では Report11・Test6・curve が読めない。ezjww 0.7.14 も同じ)。
//   node tests/regress/jwc-smoke.mjs <Qolede0NNN.html か dist/index.html> <.jwc のあるフォルダ> [画面を撮るフォルダ]
//   WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)
//   見本は作者の手元のもの (リポジトリに入れない)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], dir = process.argv[3], shots = process.argv[4];
const names = fs.readdirSync(dir).filter(n => fs.statSync(path.join(dir, n)).isFile());
const data = Object.fromEntries(names.map(n => [n, fs.readFileSync(path.join(dir, n)).toString('base64')]));
const jwcs = names.filter(n => /\.jwc$/i.test(n));
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.exposeFunction('__qdRead', n => data[n]);
  await page.addInitScript(ns => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'JWC', async *values() {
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
  let i = 0;
  for (const n of jwcs) {
    await page.evaluate(x => window.EDelivViewer.jumpToFileName(x), n);
    const okOpen = await page.waitForFunction(x => { const r = window.currentCadRenderer; return r && r.doc && r.fileData && r.fileData.name === x; }, n, { timeout: 30000 }).then(() => true, () => false);
    if (!okOpen) { check(n + ': 開く', false, await page.evaluate(() => document.body.innerText.slice(0, 200))); continue; }
    await page.waitForTimeout(500);
    const cnt = await page.evaluate(() => window.currentCadRenderer.drawableCount());
    check(n + ': 図を描く', cnt > 0, String(cnt));
    if (shots) await page.screenshot({ path: path.join(shots, 'jwc-' + (++i) + '.png') });
  }
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて ok');
process.exit(errors.length ? 1 : 0);
