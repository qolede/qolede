// 点群の道具の煙試験 (0.1071〜): 見本の点群 (地表・道路・建物・木・ノイズに分類した LAS) をその場で作ってフォルダとして開き、
// 見やすさ (陰影・色の範囲・凡例・分類の入り切り) などの道具が動くこと、ページにエラーが出ないことを確かめる。
//   node tests/regress/point-tools-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
//   WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { makeSamples } from './point-tools-samples.mjs';

const html = process.argv[2], shots = process.argv[3];
if (shots) fs.mkdirSync(shots, { recursive: true });
const files = makeSamples();
const names = Object.keys(files);
const data = Object.fromEntries(names.map(n => [n, Buffer.from(files[n]).toString('base64')]));

const browser = await chromium.launch({ ...(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER } : { channel: 'msedge' }), headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|blob:/.test(m.text())) check('コンソールのエラー', false, m.text().slice(0, 200)); });
  await page.exposeFunction('__qdRead', n => data[n]);
  await page.addInitScript(ns => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'POINTS', async *values() {
      for (const n of ns) yield { kind: 'file', name: n, getFile: async () => {
        const b = atob(await window.__qdRead(n)), u = new Uint8Array(b.length);
        for (let k = 0; k < b.length; k++) u[k] = b.charCodeAt(k);
        return new File([u], n, { lastModified: 0 });
      } };
    } });
  }, names);
  const shot = async n => { if (shots) await page.screenshot({ path: path.join(shots, n + '.png') }); };
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  const open = async n => {
    await page.evaluate(x => window.EDelivViewer.jumpToFileName(x), n);
    await page.waitForFunction(() => { const v = document.getElementById('view-points'); return v && getComputedStyle(v).display !== 'none' && v.querySelector('canvas.pv-canvas') && v.querySelector('.pv-info'); }, null, { timeout: 60000 });
    await page.waitForTimeout(700);
  };
  const click = async (text) => page.evaluate(t => { const b = Array.from(document.querySelectorAll('#view-points .pv-tools button, #view-points .pv-panel button')).find(x => x.textContent === t); if (!b) return false; b.click(); return true; }, text);

  // ---- 0.1071 見やすさ ----
  await open('site.las');
  const st0 = await page.evaluate(() => ({ edl: document.querySelector('#view-points .pv-tools button[aria-pressed="true"]')?.textContent, legend: !document.querySelector('#view-points .pv-legend').hidden }));
  check('陰影が既定で入っている', st0.edl === '陰影');
  await shot('1071-rgb-edl');
  await page.evaluate(() => { const s = document.querySelector('#view-points .pv-tools select'); s.value = 'height'; s.dispatchEvent(new Event('change')); });
  await page.waitForTimeout(300);
  check('高さのときは凡例を出す', await page.evaluate(() => !document.querySelector('#view-points .pv-legend').hidden));
  check('色・分類の欄を開く', await click('色・分類') && await page.evaluate(() => !document.querySelector('#view-points .pv-panel').hidden));
  const rows = await page.evaluate(() => Array.from(document.querySelectorAll('#view-points .pv-cls')).map(r => r.textContent));
  check('分類の行 (地表・植生・建物・ノイズ・道路)', rows.length === 5 && /2 地表/.test(rows.join()) && /6 建物/.test(rows.join()), rows.join(' | '));
  const r0 = await page.evaluate(() => [document.querySelector('#view-points .pv-panel input[type=number]').value, document.querySelectorAll('#view-points .pv-panel input[type=number]')[1].value]);
  await click('自動');
  await page.waitForTimeout(200);
  const r1 = await page.evaluate(() => [document.querySelector('#view-points .pv-panel input[type=number]').value, document.querySelectorAll('#view-points .pv-panel input[type=number]')[1].value]);
  check('「自動」で範囲が狭まる', Number(r1[0]) > Number(r0[0]) && Number(r1[1]) < Number(r0[1]), r0.join('〜') + ' → ' + r1.join('〜'));
  await shot('1071-height-auto-panel');
  // 建物とノイズを隠す
  await page.evaluate(() => { for (const r of document.querySelectorAll('#view-points .pv-cls')) if (/建物|ノイズ/.test(r.textContent)) { const c = r.querySelector('input'); c.checked = false; c.dispatchEvent(new Event('change')); } });
  await page.waitForTimeout(300);
  await page.evaluate(() => { const s = document.querySelector('#view-points .pv-tools select'); s.value = 'class'; s.dispatchEvent(new Event('change')); });
  await page.waitForTimeout(300);
  check('分類のときは凡例を出さない', await page.evaluate(() => document.querySelector('#view-points .pv-legend').hidden));
  await shot('1071-class-hidden');
  await click('陰影');
  await page.waitForTimeout(300);
  await shot('1071-class-noedl');
  await click('陰影');
  await page.keyboard.press('Escape');
} catch (e) {
  check('例外', false, String(e && e.stack || e).split('\n').slice(0, 3).join(' '));
} finally {
  await browser.close();
}
console.log(errors.length ? '\nNG ' + errors.length + ' 件' : '\nすべて ok');
process.exit(errors.length ? 1 : 0);
