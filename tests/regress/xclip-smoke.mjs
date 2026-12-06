// ブロックの切り抜き (XCLIP) の煙試験 (0.1185): 手で書いた DXF (赤の SOLID 2 つのブロックを 2 倍で挿入。図面の x 100〜120 と 140〜160) を 2 つ開く。
// 切り抜きの無い方は両方赤、(100,0)〜(125,20) で切り抜いた方は右が地の色になることを画面の画素で確かめる。見本は作るのでファイルは要らない。
//   node tests/regress/xclip-smoke.mjs <Qolede0NNN.html か dist/Qolede.html> [画面を撮るファイル]
//   WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], shotFile = process.argv[3];
const solid = x => ['0', 'SOLID', '8', '0', '62', '1', '10', x, '20', '0', '11', x + 10, '21', '0', '12', x, '22', '10', '13', x + 10, '23', '10'];
const M = a => a.flatMap(v => ['40', v]);
const mk = filter => ['0', 'SECTION', '2', 'BLOCKS', '0', 'BLOCK', '8', '0', '2', 'B', '70', '0', '10', '0', '20', '0', ...solid(0), ...solid(20), '0', 'ENDBLK', '0', 'ENDSEC',
  '0', 'SECTION', '2', 'ENTITIES', '0', 'INSERT', '5', '50', ...(filter ? ['102', '{ACAD_XDICTIONARY', '360', '51', '102', '}'] : []), '8', '0', '2', 'B', '10', '100', '20', '0', '41', '2', '42', '2', '0', 'ENDSEC',
  '0', 'SECTION', '2', 'OBJECTS', '0', 'DICTIONARY', '5', 'C', '100', 'AcDbDictionary',
  ...(filter ? ['0', 'DICTIONARY', '5', '51', '330', '50', '100', 'AcDbDictionary', '3', 'ACAD_FILTER', '360', '52',
    '0', 'DICTIONARY', '5', '52', '330', '51', '100', 'AcDbDictionary', '3', 'SPATIAL', '360', '53',
    '0', 'SPATIAL_FILTER', '5', '53', '330', '52', '100', 'AcDbFilter', '100', 'AcDbSpatialFilter', '70', '2', '10', '100', '20', '0', '10', '125', '20', '20',
    '71', '1', '72', '0', '73', '0', ...M([0.5, 0, 0, -50, 0, 0.5, 0, 0, 0, 0, 0.5, 0]), ...M([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0])] : []),
  '0', 'ENDSEC', '0', 'EOF'].join('\n') + '\n';
const data = { 'n.dxf': Buffer.from(mk(false)).toString('base64'), 'x.dxf': Buffer.from(mk(true)).toString('base64') };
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
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'XCLIP', async *values() {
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
  const px = async name => {
    await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), name);
    await page.waitForFunction(n => { const r = window.currentCadRenderer; return r && r.doc && r.fileData && r.fileData.name === n && r.doc.entities().length === 1; }, name, { timeout: 30000 });
    await page.waitForTimeout(1000);
    return page.evaluate(() => {
      const r = window.currentCadRenderer, g = r.canvas.getContext('2d'), k = r.canvas.width / r.canvas.getBoundingClientRect().width;
      const at = (x, y) => { const s = r.toScreen(x, y); return Array.from(g.getImageData(Math.round(s[0] * k), Math.round(s[1] * k), 1, 1).data); };
      return { left: at(110, 10), right: at(150, 10), bg: at(130, 30) };
    });
  };
  const n = await px('n.dxf'), x = await px('x.dxf');
  const red = c => c[0] > 200 && c[1] < 60 && c[2] < 60, same = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 8);
  check('切り抜きの無い図面: 左右とも赤', red(n.left) && red(n.right), JSON.stringify(n));
  check('切り抜いた図面: 左は赤、右は地の色', red(x.left) && same(x.right, x.bg), JSON.stringify(x));
  if (shotFile) await page.screenshot({ path: shotFile });
} finally {
  await browser.close();
}
if (errors.length) { console.log('NG ' + errors.length + ' 件'); process.exit(1); }
console.log('すべて ok');
