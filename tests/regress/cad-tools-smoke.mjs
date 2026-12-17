// 図面で測る・調べるの煙試験 (0.1351〜0.1354、dxf-viewer を参考にした案): 手で書いた DXF を開き、「測る・探す」の欄で
// 交点・四分点・挿入点に吸い付くこと、距離の ΔX・ΔY と角度、Shift で続けて測ること、「調べる」で画層・文字・ブロック名が出ることを確かめる。
//   node tests/regress/cad-tools-smoke.mjs <Qolede0NNN.html か dist/Qolede.html> [画面を撮るファイル]
//   WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], shotFile = process.argv[3];
const line = (h, layer, x1, y1, x2, y2, color = '256') => ['0', 'LINE', '5', h, '8', layer, '62', color, '10', x1, '20', y1, '11', x2, '21', y2];
const dxf = ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC',
  '0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'LAYER', '0', 'LAYER', '2', '外形', '70', '0', '62', '1', '6', 'CONTINUOUS', '0', 'ENDTAB', '0', 'ENDSEC',
  '0', 'SECTION', '2', 'BLOCKS', '0', 'BLOCK', '8', '0', '2', 'BLK', '70', '0', '10', '0', '20', '0', ...line('30', '0', 5, 5, 15, 5), '0', 'ENDBLK', '0', 'ENDSEC',
  '0', 'SECTION', '2', 'ENTITIES',
  ...line('10', '外形', 0, 0, 120, 120), ...line('11', '外形', 0, 100, 120, -20), ...line('12', '外形', 100, 50, 200, 50),
  '0', 'CIRCLE', '5', '13', '8', '0', '10', 150, '20', 60, '40', 30,
  '0', 'TEXT', '5', '14', '8', '文字', '10', 200, '20', 100, '40', 5, '1', '測点',
  '0', 'INSERT', '5', '15', '8', '0', '2', 'BLK', '10', 250, '20', 0,
  '0', 'ENDSEC', '0', 'EOF'].join('\n') + '\n';
const data = { 'm.dxf': Buffer.from(dxf).toString('base64') };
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
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'MEAS', async *values() {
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
  await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), 'm.dxf');
  await page.waitForFunction(() => { const r = window.currentCadRenderer; return r && r.doc && r.fileData && r.fileData.name === 'm.dxf'; }, null, { timeout: 30000 });
  await page.waitForTimeout(800);
  // 欄が図面の左上に重なるので、少し縮めて真ん中に置く
  const [cx, cy] = await page.evaluate(() => { const b = window.currentCadRenderer.canvas.getBoundingClientRect(); return [b.left + b.width * 0.45, b.top + b.height * 0.35]; });
  await page.mouse.move(cx, cy); await page.mouse.wheel(0, 300);
  await page.waitForTimeout(300);
  await page.locator('#tb-cadtools').click();
  await page.waitForFunction(() => !document.getElementById('cad-tools').hidden);
  // 図面の座標 → ページの座標 (回していないので仮の画面の座標と同じ)。dx・dy は画面の画素でずらす
  const at = (x, y, dx = 0, dy = 0) => page.evaluate(([x, y, dx, dy]) => {
    const r = window.currentCadRenderer, b = r.canvas.getBoundingClientRect(), s = r.toScreen(x, y);
    return [b.left + s[0] + dx, b.top + s[1] + dy];
  }, [x, y, dx, dy]);
  const click = async (x, y, dx = 0, dy = 0, mods = []) => {
    const [px, py] = await at(x, y, dx, dy);
    for (const m of mods) await page.keyboard.down(m);
    await page.mouse.move(px, py); await page.mouse.down(); await page.mouse.up();
    for (const m of mods) await page.keyboard.up(m);
    await page.waitForTimeout(80);
    return page.locator('#ct-result').innerText();
  };
  const mode = m => page.locator(`.ct-modes button[data-mode="${m}"]`).click();
  await mode('coord');
  let t = await click(50, 50, 5, -4);
  check('線どうしの交点', /X 50\.000 ・ Y 50\.000/.test(t) && /交点/.test(t), t);
  t = await click(150 - Math.sqrt(800), 50, -4, 5);
  check('線と円の交点', /X 121\.716 ・ Y 50\.000/.test(t) && /交点/.test(t), t);
  t = await click(150, 90, 5, 3);
  check('円の四分点', /X 150\.000 ・ Y 90\.000/.test(t) && /四分点/.test(t), t);
  t = await click(250, 0, 4, 4);
  check('ブロックの挿入点', /X 250\.000 ・ Y 0\.000/.test(t) && /挿入点/.test(t), t);
  t = await click(100, 50, 3, 3);
  check('T 字のつなぎ目は端点', /X 100\.000 ・ Y 50\.000/.test(t) && /端点/.test(t), t);
  await mode('dist');
  await click(0, 0, 2, 2);
  t = await click(120, 120, 2, 2);
  check('距離の ΔX・ΔY と角度', /ΔX \+120\.0 mm ・ ΔY \+120\.0 mm ・ 角度 45°/.test(t), t);
  t = await click(120, -20, 2, 2, ['Shift']);
  check('Shift で続けて測る', /距離 140\.0 mm ・ ΔX 0\.0 mm ・ ΔY −140\.0 mm ・ 角度 270°/.test(t), t);
  await mode('info');
  t = await click(25, 25, 3, -3);
  check('調べる: 線の画層・色', /種類 線/.test(t) && /画層 外形/.test(t) && /色 画層の色 \(ByLayer\) = 色番号 1 #ff0000/.test(t) && /ハンドル 10/.test(t), t.replaceAll('\n', ' / '));
  t = await click(203, 102);
  check('調べる: 文字の枠の中', /文字「測点」/.test(t) && /画層 文字/.test(t), t.replaceAll('\n', ' / '));
  t = await click(260, 5, 0, 3);
  check('調べる: ブロックの中の線', /ブロック BLK/.test(t), t.replaceAll('\n', ' / '));
  t = await click(150, 30, 0, 2);
  check('調べる: 円の半径', /半径 30\.0 mm ・ 直径 60\.0 mm/.test(t), t.replaceAll('\n', ' / '));
  if (shotFile) {
    await page.screenshot({ path: shotFile });
    await mode('coord');
    const [px, py] = await at(50, 50, 5, -4);
    await page.mouse.move(px, py);
    await page.waitForTimeout(200);
    await page.screenshot({ path: shotFile.replace(/(\.png)?$/, '-交点.png') });
  }
} finally {
  await browser.close();
}
if (errors.length) { console.log('NG ' + errors.length + ' 件'); process.exit(1); }
console.log('すべて ok');
