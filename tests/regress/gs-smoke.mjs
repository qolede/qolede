// 3D Gaussian Splatting の煙試験 (0.11081〜): 見本の 3DGS (PLY・.splat) をその場で作ってフォルダとして開き、
// 描き方 (自動・WebGPU・WebGL2・canvas) ごとに画面が出て、絵が描かれ、ページにエラーが出ないことを確かめる。
//   node tests/regress/gs-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
//   ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)。GPU が無い環境では swiftshader の WebGL2 で描く (WebGPU は使えず落ちる)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { makeSamples } from './gs-samples.mjs';

const html = process.argv[2], shots = process.argv[3];
if (shots) fs.mkdirSync(shots, { recursive: true });
const files = makeSamples();
const names = Object.keys(files);
const data = Object.fromEntries(names.map(n => [n, Buffer.from(files[n]).toString('base64')]));
const browser = await chromium.launch({ ...(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER } : { channel: 'msedge' }), headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-unsafe-webgpu'] });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  for (const engine of ['auto', 'webgl2', 'canvas']) {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 }, reducedMotion: 'reduce', locale: 'ja-JP' });
    await ctx.route(/^https?:/, r => r.abort());
    const page = await ctx.newPage();
    page.on('pageerror', e => check(engine + ' ページのエラー', false, e.message));
    page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|blob:/.test(m.text())) check(engine + ' コンソールのエラー', false, m.text().slice(0, 200)); });
    await page.exposeFunction('__qdRead', n => data[n]);
    await page.addInitScript(([ns, eng]) => {
      localStorage.setItem('edeliv-viewer-draw-engine', eng);
      window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'GS', async *values() {
        for (const n of ns) yield { kind: 'file', name: n, getFile: async () => {
          const b = atob(await window.__qdRead(n)), u = new Uint8Array(b.length);
          for (let k = 0; k < b.length; k++) u[k] = b.charCodeAt(k);
          return new File([u], n, { lastModified: 0 });
        } };
      } });
    }, [names, engine]);
    await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
    await page.locator('#folder-btn').first().click({ timeout: 3000 });
    await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
    for (const n of names) {
      await page.evaluate(x => window.EDelivViewer.jumpToFileName(x), n);
      await page.waitForFunction(() => { const v = document.getElementById('view-points'); return v && getComputedStyle(v).display !== 'none' && v.querySelector('canvas.pv-canvas') && /ガウス/.test(v.querySelector('.pv-info')?.textContent || ''); }, null, { timeout: 60000 });
      await page.waitForTimeout(800);
      const info = await page.evaluate(() => document.querySelector('#view-points .pv-info').textContent);
      check(engine + ' ' + n + ' が開く', /20,000 個のガウス/.test(info), info);
      const png = await page.locator('#view-points canvas.pv-canvas').screenshot();
      if (shots) fs.writeFileSync(path.join(shots, engine + '-' + n + '.png'), png);
      check(engine + ' ' + n + ' に絵が描かれている', png.length > 20000, png.length + ' バイト');
      // 回して描き直す
      await page.mouse.move(600, 400); await page.mouse.down(); await page.mouse.move(700, 380, { steps: 5 }); await page.mouse.up();
      await page.waitForTimeout(500);
      const png2 = await page.locator('#view-points canvas.pv-canvas').screenshot();
      check(engine + ' ' + n + ' を回すと絵が変わる', Buffer.compare(png, png2) !== 0);
    }
    await ctx.close();
  }
} finally { await browser.close(); }
if (errors.length) { console.log('NG ' + errors.length + ' 件'); process.exit(1); }
console.log('すべて ok');
