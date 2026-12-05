// 操作の煙試験: 見本のフォルダを開き、ボタンやキーを一通り押して、ページのエラーが出ないかを見る。
// 画面の比べ合わせはしない (それは run.mjs)。strict モードになった 0.292 で、押したときにだけ動く所を確かめるために作った。
//   node tests/regress/smoke.mjs <Qolede0NNN.html>
//   node tests/regress/smoke.mjs http://localhost:5173/   (【追加 0.375】npm run dev の開発サーバーを試す)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const base = process.env.QD_BASE || path.resolve(here, '../../..');   // 見本の置き場 (電子成果品ビューワーのフォルダ)
const files = ['PHOTO/P0000001.JPG', 'PHOTO/P0000002.JPG', 'tiff viewer/32bpp-None.tiff', '電子成果品CADsample/@2Dxf.dxf',
  '20251123_template_工事写真台帳.xlsx', 'tests/legacy-doc/feature-showcase.doc', 'ISO-10303-21.txt', 'Qolede配布方法の検討.md',
  'DynaCADViewer/DynaCADViewerInstall.pdf'].map(f => path.resolve(base, f));
const data = files.map(f => fs.readFileSync(f).toString('base64'));
const names = files.map(f => path.basename(f));

const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
let skipped = 0;   // 【追加 0.375】数えなかった知らせ (開発サーバーのとき)
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  const dev = /^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(process.argv[2]);
  await ctx.route(/^https?:/, r => (dev && /^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(r.request().url()) ? r.continue() : r.abort()));
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  // 【追加 0.375】開発サーバーでは、PC の通信フィルタ (AdGuard など) が http のページに差し込むもの (外への読み込みと、
  // 書式の崩れた CSP) で出る知らせは数えない。file:// の版の HTML ではどちらも起きない
  const injected = (s) => dev && (/^Failed to load resource: net::ERR_FAILED/.test(s) || /Content.Security.Policy directive 'style-src'/.test(s));

  page.on('console', m => { if (m.type() !== 'error') return; if (injected(m.text())) { skipped++; return; } errors.push('console: ' + m.text().slice(0, 200)); });
  page.on('dialog', d => d.dismiss());
  await page.exposeFunction('__qdRead', i => data[i]);
  await page.addInitScript((names) => {
    window.print = () => { window.__printed = (window.__printed || 0) + 1; };
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'SMOKE', async *values() {
      for (let i = 0; i < names.length; i++) yield { kind: 'file', name: names[i], getFile: async () => {
        const b = atob(await window.__qdRead(i)), u = new Uint8Array(b.length);
        for (let k = 0; k < b.length; k++) u[k] = b.charCodeAt(k);
        return new File([u], names[i], { lastModified: 0 });
      } };
    } });
  }, names);
  await page.goto(dev ? process.argv[2] : pathToFileURL(path.resolve(process.argv[2])).href, { waitUntil: 'load' });
  const step = async (label, fn) => {
    const before = errors.length;
    try { await fn(); } catch (e) { errors.push(label + ': ' + String(e.message).split('\n')[0]); }
    await page.waitForTimeout(600);
    console.log((errors.length > before ? 'NG ' : 'ok ') + label);
  };
  const click = (sel) => page.locator(sel).first().click({ timeout: 3000 });
  await step('フォルダを開く', async () => { await click('#folder-btn'); await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 }); });
  for (const n of names) {
    await step('開く ' + n, () => page.evaluate(n => { window.EDelivViewer.jumpToFileName(n); }, n));
    await page.waitForTimeout(1200);
  }
  await step('→ キー', () => page.keyboard.press('ArrowRight'));
  await step('← キー', () => page.keyboard.press('ArrowLeft'));
  for (const id of ['tb-zoom-in', 'tb-zoom-out', 'tb-zoom-100', 'tb-fit-width', 'tb-fit-height', 'tb-fit-both', 'tb-bg-black', 'tb-bg-white', 'tb-bg-system',
    'tb-mode-group', 'tb-mode-folder', 'tb-tree', 'tb-tree', 'btn-back', 'btn-forward', 'tb-up', 'tb-root', 'tb-cols-inc', 'tb-cols-dec',
    'tb-wheel-zoom-dir', 'tb-wheel-zoom-dir', 'tb-help', 'tb-settings', 'tb-auth']) {
    await step('押す #' + id, async () => { const b = page.locator('#' + id); if (await b.isVisible() && await b.isEnabled()) await click('#' + id); });
    await page.keyboard.press('Escape');
  }
  await step('名前で検索', async () => { await page.locator('#tb-search').fill('P000'); await page.keyboard.press('Enter'); });
  await step('検索を消す', async () => { if (await page.locator('#tb-search-clear').isVisible()) await click('#tb-search-clear'); });
  await step('印刷 (写真)', async () => { await page.evaluate(() => window.EDelivViewer.jumpToFileName('P0000001.JPG')); await page.waitForTimeout(800); await page.keyboard.press('Control+p'); await page.waitForTimeout(1500); await page.keyboard.press('Escape'); });
  await step('L キー (レイヤ)', async () => { await page.evaluate(() => window.EDelivViewer.jumpToFileName('@2Dxf.dxf')); await page.waitForTimeout(1500); await page.keyboard.press('l'); await page.keyboard.press('Escape'); });
  await step('一覧へ', async () => { await page.evaluate(() => window.EDelivViewer.tree && window.EDelivViewer.state); await page.keyboard.press('Backspace'); });
  await step('狭い画面 (タッチ UI)', async () => { await page.setViewportSize({ width: 390, height: 800 }); await page.waitForTimeout(800); await page.evaluate(() => window.EDelivViewer.jumpToFileName('P0000002.JPG')); });
  await step('広い画面に戻す', () => page.setViewportSize({ width: 1280, height: 800 }));
} finally { await browser.close(); }
if (skipped) console.log('\n(通信フィルタが差し込んだものの知らせ ' + skipped + ' 件は数えていない)');
console.log(errors.length ? '\nエラー ' + errors.length + ' 件\n' + errors.join('\n') : '\nエラーなし');
process.exit(0);
