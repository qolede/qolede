// 【追加 0.11102】IFC の断面のふた・押した面で切る・箱で切るの煙試験。
//   node tests/regress/ifc-cap-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
//   高さで切ると切り口のふた (斜線) が出て、ふたを外すと絵が変わること、押した面で切ると「押した面から」の位置が出て絵が変わること、
//   箱で X の始めを動かすと絵が変わること、断面なしで元の絵に戻ることを確かめる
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
  page.on('console', m => {  if (m.type() === 'error') check('コンソールのエラー', false, m.text().slice(0, 200)); });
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
  // 【追加 0.11103】縁の線が Worker から届くのを待つ (届く前と後で絵が変わる)
  await page.waitForFunction(() => Number(document.querySelector('#view-md .ifc-gl canvas')?.dataset.edges) > 0, null, { timeout: 30000 });
  await page.waitForTimeout(200);
  const shot = () => page.evaluate(() => {
    const c = document.querySelector('#view-md .ifc-gl canvas');
    const g = c.getContext('webgl2'), w = c.width, h = c.height, px = new Uint8Array(w * h * 4);
    g.readPixels(0, 0, w, h, g.RGBA, g.UNSIGNED_BYTE, px);
    let n = 0, sum = 0;
    for (let i = 0; i < px.length; i += 4) { if (px[i] !== px[0] || px[i + 1] !== px[1] || px[i + 2] !== px[2]) n++; sum = (sum * 31 + px[i] + px[i + 1] * 3 + px[i + 2] * 7) % 1000000007; }
    return { share: n / (w * h), sum, w, h };
  });
  const panel = page.locator('#view-md .ifc-cut');
  const sel = panel.locator('select').first();
  const cap = panel.locator('label', { hasText: 'ふた' }).locator('input');
  const p0 = await shot();
  await sel.selectOption('2');
  await panel.locator('input[type=range]').first().fill('400');
  await page.waitForTimeout(800);
  const p1 = await shot();
  check('高さで切ると絵が変わる', p1.sum !== p0.sum);
  check('ふたの欄が出る', await cap.isVisible() && await cap.isChecked());
  if (shots) await page.screenshot({ path: path.join(shots, 'cap-1.png') });
  await cap.uncheck();
  await page.waitForTimeout(800);
  const p2 = await shot();
  check('ふたを外すと絵が変わる', p2.sum !== p1.sum, JSON.stringify([p1, p2]));
  await cap.check();
  await page.waitForTimeout(800);
  check('ふたを戻すと同じ絵', (await shot()).sum === p1.sum);
  // 押した面
  await sel.selectOption('3');
  await page.waitForTimeout(200);
  check('押した面の案内', /面を押してください/.test(await panel.locator('.ifc-cut-val').innerText()));
  // 3D の上を格子の順に押し、面に当たるまで試す (当たらなければ「押してください」のまま)
  const rect = await page.locator('#view-md .ifc-gl canvas').boundingBox();
  let tries = 0;
  for (let gy = 1; gy < 8 && rect; gy++) {
    for (let gx = 1; gx < 8; gx++) {
      await page.mouse.click(rect.x + rect.width * gx / 8, rect.y + rect.height * gy / 8);
      tries++;
      await page.waitForTimeout(150);
      if (/^押した面から/.test(await panel.locator('.ifc-cut-val').innerText())) { gy = 99; break; }
    }
  }
  check('形のある所が見つかる', tries > 0 && tries < 49, String(tries));
  await page.waitForTimeout(800);
  const fv = await panel.locator('.ifc-cut-val').innerText();
  check('押した面で切る', /^押した面から .+ 奥 から先を表示$/.test(fv), fv);
  const p3 = await shot();
  check('押した面で切ると絵が変わる', p3.sum !== p0.sum);
  if (shots) await page.screenshot({ path: path.join(shots, 'cap-face.png') });
  // 箱
  await sel.selectOption('4');
  await page.waitForTimeout(300);
  const p4 = await shot();   // 箱のつまみの分だけ帯が高くなり 3D の大きさが変わるので、元の絵とは比べない
  const xs = panel.locator('.ifc-cut-box input[type=range]').first();
  await xs.fill('500');
  await page.waitForTimeout(800);
  const p5 = await shot();
  check('箱の X の始めを動かすと絵が変わる', p5.sum !== p4.sum && /^箱 /.test(await panel.locator('.ifc-cut-val').innerText()));
  if (shots) await page.screenshot({ path: path.join(shots, 'cap-box.png') });
  await xs.fill('0');
  await page.waitForTimeout(800);
  check('箱を全部に戻すと切らない絵', (await shot()).sum === p4.sum);
  await sel.selectOption('-1');
  await page.waitForTimeout(500);
  check('断面なしで元の絵に戻る', (await shot()).sum === p0.sum);
} finally { await browser.close(); }
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて ok');
process.exit(errors.length ? 1 : 0);
