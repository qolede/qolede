// 描く順 (SORTENTSTABLE) の煙試験 (0.1184): 手で書いた DXF (画層 A の赤の SOLID と、画層 B の青の SOLID が半分重なる) を 2 つ開く。
// 表の無い方は重なりが青 (画層の順で後)、表で赤を後にした方は重なりが赤になることを画面の画素で確かめる。見本は作るのでファイルは要らない。
//   node tests/regress/sortents-smoke.mjs <Qolede0NNN.html か dist/Qolede.html> [画面を撮るファイル]
//   WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], shotFile = process.argv[3];
const solid = (h, layer, x, color) => ['0', 'SOLID', '5', h, '8', layer, '62', color, '10', x, '20', '0', '11', x + 10, '21', '0', '12', x, '22', '10', '13', x + 10, '23', '10'];
const mk = sort => ['0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'BLOCK_RECORD', '0', 'BLOCK_RECORD', '5', '1F', '2', '*Model_Space', '0', 'ENDTAB', '0', 'ENDSEC',
  '0', 'SECTION', '2', 'ENTITIES', ...solid('10', 'A', 0, '1'), ...solid('11', 'B', 5, '5'), '0', 'ENDSEC',
  '0', 'SECTION', '2', 'OBJECTS', '0', 'DICTIONARY', '5', 'C', '100', 'AcDbDictionary',
  ...(sort ? ['0', 'SORTENTSTABLE', '5', '40', '330', '41', '100', 'AcDbSortentsTable', '330', '1F', '331', '10', '5', '20'] : []),
  '0', 'ENDSEC', '0', 'EOF'].join('\n') + '\n';
const data = { 'n.dxf': Buffer.from(mk(false)).toString('base64'), 's.dxf': Buffer.from(mk(true)).toString('base64') };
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
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'SORT', async *values() {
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
  const overlap = async name => {
    await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), name);
    await page.waitForFunction(n => { const r = window.currentCadRenderer; return r && r.doc && r.fileData && r.fileData.name === n && r.doc.entities().length === 2; }, name, { timeout: 30000 });
    await page.waitForTimeout(1000);
    return page.evaluate(() => {
      const r = window.currentCadRenderer, g = r.canvas.getContext('2d'), k = r.canvas.width / r.canvas.getBoundingClientRect().width;
      const s = r.toScreen(7.5, 5);
      return Array.from(g.getImageData(Math.round(s[0] * k), Math.round(s[1] * k), 1, 1).data);
    });
  };
  const blue = await overlap('n.dxf'), red = await overlap('s.dxf');
  check('表の無い図面: 重なりは青 (画層 B が後)', blue[2] > 200 && blue[0] < 60, JSON.stringify(blue));
  check('表で赤を後にした図面: 重なりは赤', red[0] > 200 && red[2] < 60, JSON.stringify(red));
  if (shotFile) await page.screenshot({ path: shotFile });
} finally {
  await browser.close();
}
if (errors.length) { console.log('NG ' + errors.length + ' 件'); process.exit(1); }
console.log('すべて ok');
