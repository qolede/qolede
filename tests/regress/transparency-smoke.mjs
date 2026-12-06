// 透明度の煙試験 (0.1182): 手で書いた DXF (赤の SOLID 2 つ。左は透明度 50% (440)、右は不透明) をフォルダから開き、
// 左の真ん中が白と赤の中間の色、右の真ん中が赤になることを画面の画素で確かめる。見本は作るのでファイルは要らない。
//   node tests/regress/transparency-smoke.mjs <Qolede0NNN.html か dist/Qolede.html> [画面を撮るファイル]
//   WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], shotFile = process.argv[3];
const name = 'tr.dxf';
const sq = (x, extra) => ['0', 'SOLID', '8', '0', '62', '1', ...extra, '10', x, '20', '0', '11', x + 10, '21', '0', '12', x, '22', '10', '13', x + 10, '23', '10'];
const dxf = ['0', 'SECTION', '2', 'ENTITIES', ...sq(0, ['440', String(0x0200007F)]), ...sq(20, []), '0', 'ENDSEC', '0', 'EOF'].join('\n') + '\n';
const data = { [name]: Buffer.from(dxf).toString('base64') };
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
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'TR', async *values() {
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
  await page.waitForFunction(() => { const r = window.currentCadRenderer; return r && r.doc && r.doc && r.doc.entities().length === 2; }, null, { timeout: 30000 });
  await page.waitForTimeout(1000);
  const px = await page.evaluate(() => {
    const r = window.currentCadRenderer, g = r.canvas.getContext('2d'), k = r.canvas.width / r.canvas.getBoundingClientRect().width;
    const at = (x, y) => { const s = r.toScreen(x, y); return Array.from(g.getImageData(Math.round(s[0] * k), Math.round(s[1] * k), 1, 1).data); };
    return { half: at(5, 5), full: at(25, 5), bg: at(15, 5) };
  });
  const [hr, hg] = px.half, [fr, fg] = px.full;
  check('右 (不透明) は赤', fr > 200 && fg < 60, JSON.stringify(px.full));
  check('左 (透明度 50%) は白と赤の中間', hr > 200 && hg > 90 && hg < 170, JSON.stringify(px.half) + ' 地 ' + JSON.stringify(px.bg));
  if (shotFile) await page.screenshot({ path: shotFile });
} finally {
  await browser.close();
}
if (errors.length) { console.log('NG ' + errors.length + ' 件'); process.exit(1); }
console.log('すべて ok');
