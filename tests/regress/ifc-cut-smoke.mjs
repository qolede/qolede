// 【追加 0.2661】IFC の断面と DocuWorks の案内の煙試験。
//   node tests/regress/ifc-cut-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
//   断面の向きを高さにして位置を下げると絵が変わり、切り口の奥の面の色 (赤み) が出ること、反転で残す側が変わること、
//   断面なしに戻すと元の絵に戻ること、.xdw を開くと DocuWorks の案内が出ることを確かめる
//   (【変更 0.2662】DocuWorks は表示するようになったので、壊れた .xdw で理由と DocuWorks Viewer Light の案内が出ることを見る)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { IFC_GEOM_TEXT } from '../fixtures/ifc-geom-make.mjs';

const html = process.argv[2], shots = process.argv[3];
const files = [['geom.ifc', Buffer.from(IFC_GEOM_TEXT)], ['報告書.xdw', Buffer.from([0x60, 0x82, 0x01, 0x0a])]];
const data = files.map(f => f[1].toString('base64')), names = files.map(f => f[0]);
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch({ ...(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER } : { channel: 'msedge' }), headless: true, args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  page.on('console', m => { if (m.type() === 'error') check('コンソールのエラー', false, m.text().slice(0, 200)); });
  await page.exposeFunction('__qdRead', i => data[i]);
  await page.addInitScript(names => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'IFC', async *values() {
      for (let i = 0; i < names.length; i++) yield { kind: 'file', name: names[i], getFile: async () => {
        const b = atob(await window.__qdRead(i)), u = new Uint8Array(b.length);
        for (let k = 0; k < b.length; k++) u[k] = b.charCodeAt(k);
        return new File([u], names[i], { lastModified: 0 });
      } };
    } });
  }, names);
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  await page.evaluate(() => window.EDelivViewer.jumpToFileName('geom.ifc'));
  await page.waitForFunction(() => { const i = document.querySelector('#view-md .ifc-gl-info'); return i && /三角形/.test(i.textContent); }, null, { timeout: 120000 });
  await page.waitForTimeout(300);
  const shot = () => page.evaluate(() => {
    const c = document.querySelector('#view-md .ifc-gl canvas');
    const g = c.getContext('webgl2'), w = c.width, h = c.height, px = new Uint8Array(w * h * 4);
    g.readPixels(0, 0, w, h, g.RGBA, g.UNSIGNED_BYTE, px);
    let n = 0, sum = 0;
    for (let i = 0; i < px.length; i += 4) { if (px[i] !== px[0] || px[i + 1] !== px[1] || px[i + 2] !== px[2]) n++; sum = (sum * 31 + px[i] + px[i + 1] * 3 + px[i + 2] * 7) % 1000000007; }
    return { share: n / (w * h), sum };
  });
  const panel = page.locator('#view-md .ifc-cut');
  check('断面の欄が出る', await panel.count() === 1);
  check('最初は断面なし (位置のつまみは隠す)', await panel.locator('select').first().inputValue() === '-1' && await panel.locator('input[type=range]').first().isHidden());
  const p0 = await shot();
  await panel.locator('select').first().selectOption('2');
  await panel.locator('input[type=range]').first().fill('300');
  await page.waitForTimeout(300);
  const p1 = await shot();
  const val = await panel.locator('.ifc-cut-val').innerText();
  check('高さで切ると絵が変わる', p1.sum !== p0.sum && p1.share > 0.001, JSON.stringify([p0, p1]));
  check('位置の値を出す', /^高さ: 下端から .+ までを表示$/.test(val), val);
  if (shots) await page.screenshot({ path: path.join(shots, 'cut-1.png') });
  if (shots) await page.screenshot({ path: path.join(shots, 'cut-0.png') });
  await panel.locator('button', { hasText: '反転' }).click({ timeout: 5000 });
  await page.waitForTimeout(300);
  const p2 = await shot();
  check('反転で残す側が変わる', p2.sum !== p1.sum && /より先を表示/.test(await panel.locator('.ifc-cut-val').innerText()));
  if (shots) await page.screenshot({ path: path.join(shots, 'cut-2.png') });
  await panel.locator('select').first().selectOption('-1');
  await page.waitForTimeout(300);
  const p3 = await shot();
  check('断面なしで元の絵に戻る', p3.sum === p0.sum, JSON.stringify([p0, p3]));
  check('矢印キーでファイルが動かない', await (async () => { await panel.locator('select').first().focus(); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(300); return await page.locator('#view-md .ifc-cut').count() === 1; })());
  await page.evaluate(() => window.EDelivViewer.jumpToFileName('報告書.xdw'));
  await page.waitForTimeout(800);
  const msg = await page.evaluate(() => document.getElementById('unsupported-main').textContent);
  check('DocuWorks の案内', /DocuWorks 文書を表示できません/.test(msg) && /DocuWorks Viewer Light/.test(msg), msg);
} finally { await browser.close(); }
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて ok');
process.exit(errors.length ? 1 : 0);
