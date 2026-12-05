// 【追加 0.1106】表示用ライブラリに渡す部品の煙試験: Word の数式 (OMML) を MathJax で描くこと (描き手を同梱のものから読む)、
// Excel 2016 からのグラフ (じょうご) を描くこと。0.1105 までは部品を渡さず、数式は空き、じょうごは何も描かなかった。
//   node tests/regress/ooxml-extras-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
//   見本はその場で作る (tests/fixtures/ooxml-extras-make.mjs)。WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { docxWithMath, xlsxWithFunnel } from '../fixtures/ooxml-extras-make.mjs';

const html = process.argv[2], shots = process.argv[3];
const files = { '数式.docx': docxWithMath(), 'じょうご.xlsx': xlsxWithFunnel() };
const data = Object.fromEntries(Object.entries(files).map(([n, b]) => [n, b.toString('base64')]));
const names = Object.keys(files);
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [], warns = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
// 表示欄の canvas の、白でない画素の数 (描いた量のめやす)
const inked = (page) => page.evaluate(() => {
  let n = 0;
  for (const cv of document.querySelectorAll('#view-office canvas')) {
    if (!cv.width || !cv.height) continue;
    let d = null;
    try { d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; } catch (e) { d = null; }
    if (!d) continue;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 0 && (d[i] < 200 || d[i + 1] < 200 || d[i + 2] < 200)) n++;
  }
  return n;
});
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => { warns.push('外へ取りに行った: ' + r.request().url()); return r.abort(); });
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  page.on('console', m => { if (/ooxml|math|部品/i.test(m.text()) && (m.type() === 'warning' || m.type() === 'error')) warns.push(m.text()); });
  await page.exposeFunction('__qdRead', n => data[n]);
  await page.addInitScript(ns => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: '工事', async *values() {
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
  // Word の数式
  await page.evaluate(() => window.EDelivViewer.jumpToFileName('数式.docx'));
  await page.waitForFunction(() => !!globalThis.__ooxmlStix2, null, { timeout: 60000 }).catch(() => {});
  check('docx: 数式の描き手 (同梱の MathJax) を読んだ', await page.evaluate(() => !!globalThis.__ooxmlStix2 && typeof globalThis.__ooxmlStix2.mathml2svg === 'function'));
  await page.waitForFunction(() => !document.querySelector('#view-office .oc-loading'), null, { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(1500);
  check('docx: ライブラリで描いた', await page.evaluate(() => !!document.querySelector('#view-office.oc-libview canvas')));
  const mathInk = await inked(page);
  if (shots) await page.screenshot({ path: path.join(shots, 'extras-math.png') });
  // Excel 2016 からのグラフ
  await page.evaluate(() => window.EDelivViewer.jumpToFileName('じょうご.xlsx'));
  await page.waitForFunction(() => !document.querySelector('#view-office .oc-loading'), null, { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(3000);
  const funnelInk = await inked(page);
  if (shots) await page.screenshot({ path: path.join(shots, 'extras-funnel.png') });
  // 描いた量: 0.1065 (部品を渡していない版) は docx 2,314・xlsx 3,277、0.1106 は docx 3,434・xlsx 81,270 (Chromium 1243、1400×900)
  check('docx: 数式の分だけ描いた量が増えた (部品なしは約 2,300)', mathInk > 2800, String(mathInk));
  check('xlsx: じょうごを描いた (部品なしは約 3,300)', funnelInk > 20000, String(funnelInk));
  const bad = warns.filter(w => /cannot cross|failed|読めません|外へ取りに行った|deprecated/i.test(w));
  check('部品の読み込みの注意・外への取得が無い', bad.length === 0, JSON.stringify(bad));
} catch (e) {
  check('例外', false, e && e.stack || String(e));
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'エラーなし');
process.exit(errors.length ? 1 : 0);
