// Office のグラフの煙試験 (0.961): 内蔵の読み取り (簡易表示) で、xlsx のシートの中のグラフ・グラフシート・docx の本文の中のグラフが
// 絵になること (0.960 までは「グラフの表示には対応していません」の枠)。表示用ライブラリで開く xlsx のグラフも今までどおり描くこと。
//   node tests/regress/dml-chart-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
//   見本はその場で作る (tests/fixtures/dml-chart-make.mjs)。簡易表示にするため、xlsx は書式の部品を入れず (ライブラリが断る)、
//   docx は本文を 1 MB を超えるまで埋める。WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { SAMPLE_BAR, SAMPLE_PIE, docxWithChart, xlsxWithCharts } from '../fixtures/dml-chart-make.mjs';

const html = process.argv[2], shots = process.argv[3];
const files = {
  '簡易.xlsx': xlsxWithCharts(SAMPLE_BAR, SAMPLE_PIE, true),
  '大きな報告書.docx': docxWithChart(7000),
  'ライブラリ.xlsx': xlsxWithCharts()
};
const data = Object.fromEntries(Object.entries(files).map(([n, b]) => [n, b.toString('base64')]));
const names = Object.keys(files);
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
const imgs = page => page.evaluate(() => [...document.querySelectorAll('#view-office img.oc-chart-img')].filter(i => i.complete && i.naturalWidth > 0).map(i => i.alt));
const phs = page => page.evaluate(() => [...document.querySelectorAll('#view-office .oc-chart')].map(e => e.textContent));
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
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
  // xlsx (簡易表示): シートの中のグラフ
  await page.evaluate(() => window.EDelivViewer.jumpToFileName('簡易.xlsx'));
  await page.waitForFunction(() => [...document.querySelectorAll('#view-office img.oc-chart-img')].some(i => i.complete && i.naturalWidth > 0), null, { timeout: 20000 }).catch(() => {});
  check('xlsx (簡易表示): シートの中のグラフが絵になる', JSON.stringify(await imgs(page)) === JSON.stringify(['工種別の数量']), JSON.stringify(await imgs(page)) + ' ' + JSON.stringify(await phs(page)));
  if (shots) await page.screenshot({ path: path.join(shots, 'chart-xlsx-sheet.png') });
  // グラフシート
  const sel = page.locator('select').filter({ has: page.locator('option', { hasText: '円' }) }).first();
  await sel.selectOption({ index: 1 }).catch(e => check('シートを選ぶ', false, e.message));
  await page.waitForFunction(() => [...document.querySelectorAll('#view-office img.oc-chart-img')].some(i => i.alt === '工事費の内訳' && i.complete && i.naturalWidth > 0), null, { timeout: 15000 }).catch(() => {});
  const t = await page.evaluate(() => document.getElementById('view-office').textContent);
  check('xlsx (簡易表示): グラフシートを描く', (await imgs(page)).includes('工事費の内訳') && !/対応していません/.test(t), JSON.stringify(await imgs(page)));
  if (shots) await page.screenshot({ path: path.join(shots, 'chart-xlsx-chartsheet.png') });
  // docx (本文が 1 MB を超えるので簡易表示)
  await page.evaluate(() => window.EDelivViewer.jumpToFileName('大きな報告書.docx'));
  await page.waitForFunction(() => [...document.querySelectorAll('#view-office img.oc-chart-img')].some(i => i.complete && i.naturalWidth > 0), null, { timeout: 60000 }).catch(() => {});
  check('docx (簡易表示): 本文の中のグラフが絵になる', JSON.stringify(await imgs(page)) === JSON.stringify(['月別の出来高']), JSON.stringify(await imgs(page)) + ' ' + JSON.stringify(await phs(page)));
  if (shots) { await page.locator('#view-office img.oc-chart-img').first().scrollIntoViewIfNeeded().catch(() => {}); await page.screenshot({ path: path.join(shots, 'chart-docx.png') }); }
  // 表示用ライブラリの xlsx (今までどおり。canvas に描くので、枠の知らせが出ないことだけを見る)
  await page.evaluate(() => window.EDelivViewer.jumpToFileName('ライブラリ.xlsx'));
  await page.waitForTimeout(5000);
  check('xlsx (表示用ライブラリ): 枠の知らせを出さない', (await phs(page)).length === 0, JSON.stringify(await phs(page)));
  if (shots) await page.screenshot({ path: path.join(shots, 'chart-xlsx-lib.png') });
} catch (e) {
  check('例外', false, e && e.stack || String(e));
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて ok');
process.exit(errors.length ? 1 : 0);
