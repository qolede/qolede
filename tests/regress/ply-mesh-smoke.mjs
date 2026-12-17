// 【追加 0.6073】面のある PLY の煙試験: 点群の画面に「面 (3D)」が出て、押すと 3D メッシュの画面で面を描き、「点群に戻る」で点群に戻るか。
//   node tests/regress/ply-mesh-smoke.mjs <Qolede0NNN.html か dist/index.html> <面のある .ply のあるフォルダ> [画面を撮るフォルダ]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], dir = process.argv[3], shots = process.argv[4];
const names = fs.readdirSync(dir).filter(n => /\.ply$/i.test(n));
const data = names.map(n => fs.readFileSync(path.join(dir, n)).toString('base64'));
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch({ ...(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER } : { channel: 'msedge' }), headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const errors = [];
let ng = 0;
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text().slice(0, 200)); });
  await page.exposeFunction('__qdRead', i => data[i]);
  await page.addInitScript((names) => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'PC', async *values() {
      for (let i = 0; i < names.length; i++) yield { kind: 'file', name: names[i], getFile: async () => {
        const b = atob(await window.__qdRead(i)), u = new Uint8Array(b.length);
        for (let k = 0; k < b.length; k++) u[k] = b.charCodeAt(k);
        return new File([u], names[i], { lastModified: 0 });
      } };
    } });
  }, names);
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  const step = async (label, fn) => {
    const before = errors.length;
    try { await fn(); } catch (e) { errors.push(label + ': ' + String(e.message).split('\n')[0]); }
    await page.waitForTimeout(300);
    const bad = errors.length > before;
    if (bad) ng++;
    console.log((bad ? 'NG ' : 'ok ') + label);
  };
  const shot = async n => { if (shots) await page.screenshot({ path: path.join(shots, n + '.png') }); };
  await step('フォルダを開く', async () => { await page.locator('#folder-btn').first().click({ timeout: 3000 }); await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 }); });
  for (const n of names) {
    await step('点群で開いて「面 (3D)」が出る ' + n, async () => {
      await page.evaluate(n => { window.EDelivViewer.jumpToFileName(n); }, n);
      await page.waitForSelector('#view-points canvas.pv-canvas', { timeout: 60000 });
      await page.locator('#view-points .pv-tools button', { hasText: '面 (3D)' }).waitFor({ timeout: 10000 });
      await shot(n.replace(/\W/g, '_') + '-points');
    });
    await step('「面 (3D)」で面を描く ' + n, async () => {
      await page.locator('#view-points .pv-tools button', { hasText: '面 (3D)' }).click();
      await page.waitForFunction(() => /三角形/.test((document.querySelector('#view-points .ifc-gl-info') || {}).textContent || ''), null, { timeout: 60000 });
      const info = await page.evaluate(() => document.querySelector('#view-points .ifc-gl-info').textContent);
      const box = await page.locator('#view-points .ifc-gl canvas').boundingBox();
      console.log('   ', info, JSON.stringify(box));
      if (!box || box.width < 200 || box.height < 200) throw new Error('3D の欄が小さい');
      await page.waitForTimeout(800);
      await shot(n.replace(/\W/g, '_') + '-mesh');
    });
    await step('「点群に戻る」 ' + n, async () => {
      await page.locator('#view-points .ifc-bar button', { hasText: '点群に戻る' }).click();
      await page.waitForSelector('#view-points canvas.pv-canvas', { timeout: 60000 });
      await page.locator('#view-points .pv-tools button', { hasText: '面 (3D)' }).waitFor({ timeout: 10000 });
    });
  }
} finally {
  await browser.close();
}
for (const e of errors) console.log('  ', e);
console.log(ng || errors.length ? 'NG' : 'ok');
process.exit(ng || errors.length ? 1 : 0);
