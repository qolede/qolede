// 多角形のビューポートとビューポートごとに凍結した画層の煙試験 (0.1179): acad-ts 3.10 の DwgWriter で作った見本 (QD_VP_SAMPLES の
// vp_AC1018.dwg。見本はリポジトリに入れない。中身は tests/unit/viewport-1179.test.ts の頭) を開き、用紙の画面の画素で確かめる。
//   1 つ目の窓 (用紙の中心 50,50) は画層 SUNPO (円) を凍結: 円の上の点は地の色、線 (KABE) は描かれる。
//   2 つ目の窓 (中心 190,50) は三角形で切る: 円は描かれ、線の三角形の外の部分 (220,80) は地の色、内の部分 (200,60) は描かれる。
//   QD_VP_SAMPLES=<見本のフォルダー> node tests/regress/viewport-smoke.mjs <Qolede0NNN.html か dist/Qolede.html> [画面を撮るファイル]
//   WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], shotFile = process.argv[3], dir = process.env.QD_VP_SAMPLES || '';
const name = 'vp_AC1018.dwg';
if (!dir || !fs.existsSync(path.join(dir, name))) { console.log('見本が無いので飛ばす (QD_VP_SAMPLES)'); process.exit(0); }
const data = { [name]: fs.readFileSync(path.join(dir, name)).toString('base64') };

const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.exposeFunction('__qdRead', n => data[n]);
  await page.addInitScript(ns => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'VP', async *values() {
      for (const n of ns) yield { kind: 'file', name: n, getFile: async () => {
        const b = atob(await window.__qdRead(n)), u = new Uint8Array(b.length);
        for (let k = 0; k < b.length; k++) u[k] = b.charCodeAt(k);
        return new File([u], n, { lastModified: 0 });
      } };
    } });
  }, Object.keys(data));
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), name);
  await page.waitForFunction(() => { const r = window.currentCadRenderer; return r && r.doc && r._viewportClips && r._viewportClips.length === 2; }, null, { timeout: 30000 });
  await page.waitForTimeout(1000);
  const px = await page.evaluate(() => {
    const r = window.currentCadRenderer, g = r.canvas.getContext('2d'), k = r.canvas.width / r.canvas.getBoundingClientRect().width;
    // 7×7 の画素のうち地と違う色があるか (線は細いので 1 点では外れることがある)
    const bgS = r.toScreen(120, 50), bgD = g.getImageData(Math.round(bgS[0] * k), Math.round(bgS[1] * k), 1, 1).data;
    const ink = (x, y) => { const s = r.toScreen(x, y), d = g.getImageData(Math.round(s[0] * k) - 3, Math.round(s[1] * k) - 3, 7, 7).data;
      for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - bgD[0]) + Math.abs(d[i + 1] - bgD[1]) + Math.abs(d[i + 2] - bgD[2]) + Math.abs(d[i + 3] - bgD[3]) > 60) return true; return false; };
    const R = 10 * 80 / 120;
    return { poly: r._viewportClips.map(v => v.poly ? v.poly.length : 0), c1: ink(50 + R, 50), l1: ink(70, 70), c2: ink(190 + R, 50), lIn: ink(200, 60), lOut: ink(220, 80) };
  });
  check('2 つ目の窓は三角形で切る', JSON.stringify(px.poly.slice().sort()) === '[0,3]', JSON.stringify(px.poly));
  check('1 つ目の窓: 凍結した画層の円は描かない', !px.c1);
  check('1 つ目の窓: 線は描く', px.l1);
  check('2 つ目の窓: 円は描く', px.c2);
  check('2 つ目の窓: 三角形の内の線は描く', px.lIn);
  check('2 つ目の窓: 三角形の外の線は描かない', !px.lOut);
  if (shotFile) await page.screenshot({ path: shotFile });
} finally {
  await browser.close();
}
if (errors.length) { console.log('NG ' + errors.length + ' 件'); process.exit(1); }
console.log('すべて ok');
