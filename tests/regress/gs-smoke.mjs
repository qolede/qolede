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
    if (engine === 'canvas') {   // 【0.11208】一覧の縮小画像: 3DGS の楕円の絵 (白紙でない) が出る
      const stats = await page.waitForFunction(() => {
        const out = {};
        for (const it of document.querySelectorAll('.gallery-item')) {
          const c = it.querySelector('canvas'); if (!c || !c.width) continue;
          const nm = it.textContent.trim();
          const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          let dark = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 250 || d[i + 1] < 250 || d[i + 2] < 250) dark++;
          out[nm] = dark / (d.length / 4);
        }
        return Object.keys(out).length >= 3 ? out : false;
      }, null, { timeout: 60000 }).then(h => h.jsonValue()).catch(() => ({}));
      const ks = Object.keys(stats);
      check('一覧の縮小画像が出る', ks.length >= 3, JSON.stringify(stats));
      for (const nm of ks) if (/scene(-sh)?\.(ply|splat)|\.spz|\.ksplat/.test(nm)) check('縮小画像 ' + nm + ' が白紙でない', stats[nm] > 0.05, String(stats[nm]));
    }
    for (const n of names) {
      // .glb は「3D・部品」の入口 (文書の画面) から開くので、画面の id は問わず canvas と情報の欄で見る
      await page.evaluate(x => window.EDelivViewer.jumpToFileName(x), n);
      await page.waitForFunction(() => { const c = document.querySelector('canvas.pv-canvas'); return c && c.offsetParent !== null && /ガウス/.test(document.querySelector('.pv-info')?.textContent || ''); }, null, { timeout: 60000 });
      await page.waitForTimeout(800);
      const info = await page.evaluate(() => document.querySelector('.pv-info').textContent);
      check(engine + ' ' + n + ' が開く', /20,000 個のガウス/.test(info), info);
      const png = await page.locator('canvas.pv-canvas').screenshot();
      if (shots) fs.writeFileSync(path.join(shots, engine + '-' + n + '.png'), png);
      check(engine + ' ' + n + ' に絵が描かれている', png.length > 20000, png.length + ' バイト');
      // 回して描き直す
      await page.mouse.move(600, 400); await page.mouse.down(); await page.mouse.move(700, 380, { steps: 5 });
      // 【0.12021】高次の色: 回した直後のコマと、止まってしばらく後のコマが同じ色 (前は止まって 0.12 秒後に色が変わった)
      let still = null;
      if (/-sh/.test(n) && engine !== 'auto') {
        // 描いた絵は次のコマで消える (preserveDrawingBuffer なし) ので、描く番の直後に読む。同じ向きのまま描き直させるのは大きさの知らせ
        still = await page.evaluate(() => new Promise(done => {
          const c = document.querySelector('canvas.pv-canvas'), host = c.parentElement, out = [];
          const read = () => { const t = new OffscreenCanvas(c.width, c.height).getContext('2d'); t.drawImage(c, 0, 0); return t.getImageData(0, 0, c.width, c.height).data; };
          const fire = dx => host.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: 700 + dx, clientY: 380, bubbles: true, buttons: 1 }));
          fire(60);
          requestAnimationFrame(() => { out.push(read()); setTimeout(() => { fire(60); requestAnimationFrame(() => { out.push(read()); let dif = 0, lit = 0; for (let i = 0; i < out[0].length; i++) { dif = Math.max(dif, Math.abs(out[0][i] - out[1][i])); if (out[0][i] > 60) lit++; } done({ dif, lit }); }); }, 500); });
        }));
      }
      await page.mouse.up();
      if (still) check(engine + ' ' + n + ' 回している間と止まった後の色が同じ', still.dif <= 1 && still.lit > 1000, JSON.stringify(still));
      await page.waitForTimeout(500);
      const png2 = await page.locator('canvas.pv-canvas').screenshot();
      check(engine + ' ' + n + ' を回すと絵が変わる', Buffer.compare(png, png2) !== 0);
      if (n === 'scene.ply') {   // 【0.11207】切り出し: 範囲を絞ると数が減り、もとに戻すと全部に戻る
        await page.locator('.pv-tools button', { hasText: '切り出し' }).click();
        await page.evaluate(() => { const r = document.querySelector('.pv-crop input'); r.value = '60'; r.dispatchEvent(new Event('input')); });
        await page.waitForTimeout(400);
        const i1 = await page.evaluate(() => document.querySelector('.pv-info').textContent);
        const m = /([\d,]+) \/ 20,000 個/.exec(i1);
        check(engine + ' 切り出しで数が減る', !!m && Number(m[1].replaceAll(',', '')) < 20000, i1);
        const png3 = await page.locator('canvas.pv-canvas').screenshot();
        check(engine + ' 切り出しで絵が変わる', Buffer.compare(png2, png3) !== 0);
        await page.locator('.pv-crop button', { hasText: 'もとに戻す' }).click();
        await page.waitForTimeout(400);
        const i2 = await page.evaluate(() => document.querySelector('.pv-info').textContent);
        check(engine + ' もとに戻すと全部', /^scene\.ply ・ 20,000 個のガウス/.test(i2), i2);
        await page.locator('.pv-tools button', { hasText: '切り出し' }).click();
      }
    }
    await ctx.close();
  }
} finally { await browser.close(); }
if (errors.length) { console.log('NG ' + errors.length + ' 件'); process.exit(1); }
console.log('すべて ok');
