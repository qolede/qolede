// 一太郎の柱 (ヘッダー・フッター) の煙試験 (0.1019): フォルダの一太郎文書を開き、用紙に柱 (.jtd-header) が描けることを確かめる。
//   node tests/regress/jtd-header-smoke.mjs <Qolede0NNN.html か dist/index.html> <一太郎文書のあるフォルダ> [画面を撮るフォルダ]
//   WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)。柱の無い文書は数えるだけ
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], dir = process.argv[3], shots = process.argv[4];
const names = fs.readdirSync(dir).filter(n => /\.(jtd|jtt|jtdc|jttc)$/i.test(n));
const data = Object.fromEntries(names.map(n => [n, fs.readFileSync(path.join(dir, n)).toString('base64')]));
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.exposeFunction('__qdRead', n => data[n]);
  await page.addInitScript(ns => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'JTD', async *values() {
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
  for (const n of names) {
    await page.evaluate(x => window.EDelivViewer.jumpToFileName(x), n);
    await page.waitForFunction(() => document.querySelectorAll('.jtd-page').length > 0, null, { timeout: 30000 });
    await page.waitForTimeout(1500);
    const info = await page.evaluate(() => {
      const pgs = [...document.querySelectorAll('.jtd-page')];
      return { pages: pgs.length, heads: pgs.slice(0, 4).map(pg => [...pg.querySelectorAll('.jtd-header')].map(d => {
        const a = d.getBoundingClientRect(), b = pg.getBoundingClientRect();
        return d.textContent.trim().slice(0, 20) + ' @x' + Math.round((a.left + a.right) / 2 - b.left) + ' top' + Math.round(a.top - b.top) + ' bottom' + Math.round(b.bottom - a.bottom);
      })) };
    });
    check(n + ': 用紙', info.pages > 0, info.pages + ' 枚 ' + JSON.stringify(info.heads));
    if (shots) {
      const pg = page.locator('.jtd-page').nth(Math.min(2, info.pages - 1));
      await pg.scrollIntoViewIfNeeded();
      await pg.screenshot({ path: path.join(shots, 'jtd-' + (++i) + '.png') });
    }
  }
} finally {
  await browser.close();
}
if (errors.length) { console.log('NG ' + errors.length + ' 件'); process.exit(1); }
console.log('すべて ok');
