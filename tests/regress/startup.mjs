// 起動の速さを測る (0.380)。起動画面が最初に描かれてから、本体が動き出す (EDelivViewer.jumpToFileName ができる) までの間。
// file:// で開き、5 回の中央値を出す。
//   node tests/regress/startup.mjs <Qolede0NNN.html> [回数]
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const url = pathToFileURL(path.resolve(process.argv[2])).href;
const n = Number(process.argv[3]) || 5;
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const rows = [];
try {
  for (let i = 0; i < n; i++) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx.route(/^https?:/, r => r.abort());
    const page = await ctx.newPage();
    await page.addInitScript(() => {
      let v;
      Object.defineProperty(window, 'EDelivViewer', {
        configurable: true,
        get() { return v; },
        set(x) { v = x; if (x && x.jumpToFileName && !window.__qdReady) window.__qdReady = performance.now(); },
      });
      document.addEventListener('DOMContentLoaded', () => { window.__qdDcl = performance.now(); });
    });
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__qdReady, null, { timeout: 30000 });
    const r = await page.evaluate(() => {
      const fp = performance.getEntriesByType('paint').find(e => e.name === 'first-paint');
      return { paint: fp ? fp.startTime : NaN, ready: window.__qdReady, dcl: window.__qdDcl };
    });
    rows.push(r);
    await ctx.close();
  }
} finally { await browser.close(); }
const med = (k) => { const v = rows.map(r => r[k]).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; };
const f = (x) => Math.round(x) + ' ms';
console.log('最初の描画 ' + f(med('paint')) + '・本体が動く ' + f(med('ready')) + '・HTML を読み終える ' + f(med('dcl')) +
  '・間 ' + f(med('ready') - med('paint')) + '  (' + n + ' 回の中央値)');
