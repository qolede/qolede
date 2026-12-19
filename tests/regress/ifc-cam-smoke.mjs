// 【追加 0.10814】IFC の 3D の見方 (決まった向き・正射影・カーソルの所へ寄る・押した所を中心に回す) の煙試験。
//   node tests/regress/ifc-cam-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
//   向きを選ぶと絵が変わること、正射影の入り切りで絵が変わり戻ること、ホイールで寄ってもカーソルの下の物 (壁) が動かないこと、
//   壁を押して回しても押した所に壁が残ることを確かめる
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
  // 【追加 0.10813】縁の線が Worker から届くのを待つ (届く前と後で絵が変わる)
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
  const cam = page.locator('#view-md .ifc-cam');
  const view = cam.locator('select'), ortho = cam.locator('label', { hasText: '正射影' }).locator('input');
  const canvas = page.locator('#view-md .ifc-gl canvas');
  // 画面の点 (CSS の画素) の色 [r, g, b]
  const px = (x, y) => page.evaluate(([x, y]) => {
    const c = document.querySelector('#view-md .ifc-gl canvas'), r = c.getBoundingClientRect(), g = c.getContext('webgl2'), o = new Uint8Array(4);
    g.readPixels(Math.round((x - r.left) / r.width * c.width), Math.round((1 - (y - r.top) / r.height) * c.height), 1, 1, g.RGBA, g.UNSIGNED_BYTE, o);
    return [o[0], o[1], o[2]];
  }, [x, y]);
  const red = c => c[0] > c[2] + 60 && c[0] > c[1] + 60;   // 壁 (赤)
  // 赤い画素を格子で探す (真ん中から遠い所を選ぶ)
  const findRed = async () => {
    const b = await canvas.boundingBox();
    let best = null;
    for (let gy = 1; gy < 16; gy++) for (let gx = 1; gx < 16; gx++) {
      const x = b.x + b.width * gx / 16, y = b.y + b.height * gy / 16;
      if (!red(await px(x, y))) continue;
      // 周りも赤い所 (縁でない所)
      if (!red(await px(x + 6, y)) || !red(await px(x - 6, y)) || !red(await px(x, y + 6)) || !red(await px(x, y - 6))) continue;
      const d = Math.hypot(x - b.x - b.width / 2, y - b.y - b.height / 2);
      if (!best || d > best.d) best = { x, y, d };
    }
    return best;
  };
  check('見方の欄', await view.isVisible() && await ortho.isVisible() && !(await ortho.isChecked()));
  const p0 = await shot();
  await view.selectOption('front');
  await page.waitForTimeout(300);
  const pf = await shot();
  check('前から見ると絵が変わる', pf.sum !== p0.sum && await view.inputValue() === '');
  await view.selectOption('top');
  await page.waitForTimeout(300);
  const pt = await shot();
  check('上から見ると絵が変わる', pt.sum !== pf.sum);
  if (shots) await page.screenshot({ path: path.join(shots, 'cam-top.png') });
  await ortho.check();
  await page.waitForTimeout(300);
  const po = await shot();
  check('正射影で絵が変わる', po.sum !== pt.sum);
  if (shots) await page.screenshot({ path: path.join(shots, 'cam-top-ortho.png') });
  await ortho.uncheck();
  await page.waitForTimeout(300);
  check('正射影を外すと戻る', (await shot()).sum === pt.sum);
  // ホイール: 等角で、壁の上で寄っても壁はカーソルの下に残る
  await view.selectOption('iso');
  await page.waitForTimeout(300);
  const w = await findRed();
  check('壁が見つかる', !!w);
  if (w) {
    await page.mouse.move(w.x, w.y);
    for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, -100); await page.waitForTimeout(80); }
    await page.waitForTimeout(300);
    const pz = await shot();
    check('ホイールで寄ると絵が変わる', pz.sum !== p0.sum);
    check('寄ってもカーソルの下は壁', red(await px(w.x, w.y)), JSON.stringify(await px(w.x, w.y)));
    if (shots) await page.screenshot({ path: path.join(shots, 'cam-zoom.png') });
  }
  // 押した所を中心に回す
  await view.selectOption('iso');
  await page.waitForTimeout(300);
  const w2 = await findRed();
  if (w2) {
    await page.mouse.move(w2.x, w2.y);
    await page.mouse.down();
    await page.waitForTimeout(300);   // 光線の答えを待つ
    for (let i = 1; i <= 10; i++) { await page.mouse.move(w2.x + i * 8, w2.y + i * 3); await page.waitForTimeout(30); }
    await page.mouse.up();
    await page.waitForTimeout(300);
    const pr = await shot();
    check('ドラッグで回る', pr.sum !== p0.sum);
    check('回しても押した所は壁', red(await px(w2.x, w2.y)), JSON.stringify(await px(w2.x, w2.y)));
    if (shots) await page.screenshot({ path: path.join(shots, 'cam-orbit.png') });
  }
} finally { await browser.close(); }
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて ok');
process.exit(errors.length ? 1 : 0);
