// 地理的位置 (GEODATA) の煙試験 (0.1183): フォルダの DWG・DXF を開き、地理的位置のあるものは「地図」(G) で図面の線が地図に重なること・
// 一覧の座標系が出ること、無いものは地図を出さないことを確かめる。
//   node tests/regress/geodata-smoke.mjs <Qolede0NNN.html か dist/index.html> <DWG・DXF のあるフォルダ> [画面を撮るフォルダ]
//   WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)
//   見本は tests/unit/geodata-1183.test.ts の QD_GEO_SAMPLES と同じ (リポジトリには入れない)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], dir = process.argv[3], shots = process.argv[4];
const names = fs.readdirSync(dir).filter(n => fs.statSync(path.join(dir, n)).isFile());
const data = Object.fromEntries(names.map(n => [n, fs.readFileSync(path.join(dir, n)).toString('base64')]));
const cads = names.filter(n => /\.(dwg|dxf)$/i.test(n));
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
const shot = async (page, n) => { if (shots) await page.screenshot({ path: path.join(shots, n) }); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.exposeFunction('__qdRead', n => data[n]);
  await page.addInitScript(ns => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'GEO', async *values() {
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
  const open = async n => {
    await page.evaluate(x => window.EDelivViewer.jumpToFileName(x), n);
    await page.waitForFunction(x => { const r = window.currentCadRenderer; return r && r.doc && r.fileData && r.fileData.name === x; }, n, { timeout: 30000 });
    await page.waitForTimeout(800);
  };
  let i = 0;
  for (const n of cads) {
    await open(n);
    const geo = await page.evaluate(() => !!window.currentCadRenderer.doc._geo);
    const btn = await page.evaluate(() => { const b = document.getElementById('dock-geo'); return !!b && getComputedStyle(b).display !== 'none'; });
    check(n + ': 地図のボタン' + (geo ? 'を出す' : 'を出さない'), btn === geo);
    if (!geo) continue;
    await page.keyboard.press('g');
    await page.waitForFunction(() => document.querySelector('#view-geo .go-list .go-item .go-zoom') || [...document.querySelectorAll('#view-geo .go-item')].some(x => x.textContent.length > 30), null, { timeout: 20000 }).catch(() => {});
    const st = await page.evaluate(() => [...document.querySelectorAll('#view-geo .go-item')].map(x => x.textContent + ' | ' + (x.getAttribute('title') || '')));
    const drawn = await page.evaluate(() => document.querySelectorAll('#view-geo .go-item .go-zoom').length);
    const lines = await page.evaluate(() => document.querySelectorAll('#view-geo .leaflet-overlay-pane canvas, #view-geo .leaflet-overlay-pane path').length);
    const empty = await page.evaluate(() => window.currentCadRenderer.doc.entities().length === 0);
    if (empty) check(n + ': 図形の無い図面は「描ける線がありません」', st.some(x => /描ける線がありません/.test(x)), JSON.stringify(st));
    else check(n + ': 地図に図面を重ねる', drawn > 0 && lines > 0, JSON.stringify(st));
    if (/geo9_/.test(n)) check(n + ': 平面直角座標系 第 9 系', st.some(x => /第 9 系/.test(x)));
    await shot(page, 'geo-' + (++i) + '.png');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  }
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて通りました');
process.exit(errors.length ? 1 : 0);
