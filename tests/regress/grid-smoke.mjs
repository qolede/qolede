// グリッドデータの煙試験 (0.958): 見本 (基盤地図情報の数値標高モデルの形の XML・ESRI ASCII グリッドと .prj・格子に並んだ X Y Z の文字) を
// その場で作ってフォルダとして開き、段彩の図・3D が出ること・升を指すと高さが出ること・地図に重ねられることを確かめる。
//   node tests/regress/grid-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
//   WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], shots = process.argv[3];
if (shots) fs.mkdirSync(shots, { recursive: true });

// ---- 見本 ----
const hill = (x, y) => 120 + 380 * Math.exp(-(x * x + y * y) / 0.08) + 40 * Math.sin(x * 9) * Math.cos(y * 7);
function fgDem() {
  const nx = 225, ny = 150, lat0 = 35.35, lon0 = 138.7375, dlat = 0.008333333 / ny, dlon = 0.0125 / nx;
  const rows = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = i / nx - 0.5, y = (ny - 1 - j) / ny - 0.5;
    rows.push(x < -0.42 && y < -0.2 ? 'データなし,-9999.' : '地表面,' + hill(x, y).toFixed(2));
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<Dataset xsi:schemaLocation="http://fgd.gsi.go.jp/spec/2008/FGD_GMLSchema FGD_GMLSchema.xsd" xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns="http://fgd.gsi.go.jp/spec/2008/FGD_GMLSchema" gml:id="Dataset1">
<description>見本</description>
<DEM gml:id="DEM001"><fid>fgoid:10-00100-15-60101-53381617</fid><lfSpanFr gml:id="DEM001-1"><gml:timePosition>2016-10-01</gml:timePosition></lfSpanFr><devDate gml:id="DEM001-2"><gml:timePosition>2016-10-01</gml:timePosition></devDate><orgGILvl>0</orgGILvl><orgMDId>H2KL1</orgMDId>
<type>5mメッシュ（標高）</type><mesh>53381617</mesh>
<coverage gml:id="DEM001-3">
<gml:boundedBy><gml:Envelope srsName="fguuid:jgd2011.bl"><gml:lowerCorner>${lat0} ${lon0}</gml:lowerCorner><gml:upperCorner>${(lat0 + dlat * ny).toFixed(9)} ${(lon0 + dlon * nx).toFixed(9)}</gml:upperCorner></gml:Envelope></gml:boundedBy>
<gml:gridDomain><gml:Grid dimension="2" gml:id="DEM001-4"><gml:limits><gml:GridEnvelope><gml:low>0 0</gml:low><gml:high>${nx - 1} ${ny - 1}</gml:high></gml:GridEnvelope></gml:limits><gml:axisLabels>x y</gml:axisLabels></gml:Grid></gml:gridDomain>
<gml:rangeSet><gml:DataBlock><gml:rangeParameters><QuantityList uom="DEM構成点"></QuantityList></gml:rangeParameters><gml:tupleList>
${rows.join('\n')}
</gml:tupleList></gml:DataBlock></gml:rangeSet>
<gml:coverageFunction><gml:GridFunction><gml:sequenceRule order="+x-y">Linear</gml:sequenceRule><gml:startPoint>0 0</gml:startPoint></gml:GridFunction></gml:coverageFunction>
</coverage></DEM></Dataset>`;
}
// 第 9 系の平面直角 (1 m の升)。ESRI は x が東 (Y)
const Y0 = -12000, X0 = -36000;
function asc() {
  const nx = 240, ny = 180, out = ['ncols ' + nx, 'nrows ' + ny, 'xllcorner ' + Y0, 'yllcorner ' + X0, 'cellsize 1', 'NODATA_value -9999'];
  for (let j = 0; j < ny; j++) { const r = []; for (let i = 0; i < nx; i++) r.push(i > 200 && j > 150 ? '-9999' : (30 + 6 * Math.sin(i / 15) + 4 * Math.cos(j / 11) + j * 0.05).toFixed(2)); out.push(r.join(' ')); }
  return out.join('\n') + '\n';
}
const PRJ9 = 'PROJCS["JGD2011 / Japan Plane Rectangular CS IX",GEOGCS["JGD2011",DATUM["Japanese_Geodetic_Datum_2011",SPHEROID["GRS 1980",6378137,298.257222101]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",36],PARAMETER["central_meridian",139.833333333333],PARAMETER["scale_factor",0.9999],PARAMETER["false_easting",0],PARAMETER["false_northing",0],UNIT["metre",1]]';
function xyz() {
  const out = [];
  for (let j = 0; j < 80; j++) for (let i = 0; i < 100; i++) out.push((Y0 + 300 + i * 0.5).toFixed(3) + ',' + (X0 + 100 + j * 0.5).toFixed(3) + ',' + (25 + Math.hypot(i - 50, j - 40) * 0.1).toFixed(3));
  return out.join('\r\n') + '\r\n';
}
const files = { 'FG-GML-5338-16-17-DEM5A-20161001.xml': fgDem(), 'GRID_1M.asc': asc(), 'GRID_1M.prj': PRJ9, 'GRID_05M.txt': xyz(), 'GRID_05M.xyz': xyz().replaceAll(',', ' ') };
const data = Object.fromEntries(Object.entries(files).map(([n, t]) => [n, Buffer.from(t, 'utf8').toString('base64')]));
const names = Object.keys(files);

const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
const shot = async (page, n) => { if (shots) await page.screenshot({ path: path.join(shots, n) }); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.exposeFunction('__qdRead', n => data[n]);
  await page.addInitScript(ns => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'GRID', async *values() {
      for (const n of ns) yield { kind: 'file', name: n, getFile: async () => {
        const b = atob(await window.__qdRead(n)), u = new Uint8Array(b.length);
        for (let k = 0; k < b.length; k++) u[k] = b.charCodeAt(k);
        return new File([u], n, { lastModified: 0 });
      } };
    } });
  }, names);
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  const want = { 'FG-GML-5338-16-17-DEM5A-20161001.xml': /225 列 × 150 行.*経緯度/s, 'GRID_1M.asc': /240 列 × 180 行/, 'GRID_05M.txt': /100 列 × 80 行/ };
  for (const n of Object.keys(want)) {
    await page.evaluate(x => window.EDelivViewer.jumpToFileName(x), n);
    const ok = await page.waitForFunction(() => { const i = document.querySelector('.gv-wrap .pv-info'); return i && i.textContent; }, null, { timeout: 20000 }).then(() => true, () => false);
    const info = ok ? await page.evaluate(() => document.querySelector('.gv-wrap .pv-info').textContent) : '';
    check(n + ': 段彩の図', ok && want[n].test(info), info.slice(0, 160));
    await page.waitForTimeout(300);
    // 図の真ん中を指すと高さが出る
    const c = await page.evaluate(() => { const r = document.querySelector('.gv-canvas').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
    await page.mouse.move(c[0], c[1]);
    await page.waitForTimeout(200);
    const ro = await page.evaluate(() => document.querySelector('.gv-readout').textContent);
    check(n + ': 指した升の高さ', /高さ [\d,.]+ m/.test(ro), ro);
    await shot(page, 'grid-' + n.replace(/\W+/g, '_') + '-2d.png');
    await page.locator('.gv-wrap .pv-tools button', { hasText: '3D' }).click();
    await page.waitForTimeout(600);
    const has3d = await page.evaluate(() => !!document.querySelector('.gv-3d canvas.ld-gl3d') && !document.querySelector('.gv-3d').hidden);
    check(n + ': 3D', has3d);
    await shot(page, 'grid-' + n.replace(/\W+/g, '_') + '-3d.png');
    await page.locator('.gv-wrap .pv-tools button', { hasText: '段彩' }).click();
  }
  // .xyz は点群で開き、操作の「段彩」で段彩の図に替え、「点群」で戻る
  await page.evaluate(x => window.EDelivViewer.jumpToFileName(x), 'GRID_05M.xyz');
  const gb = page.locator('#view-points .pv-tools button', { hasText: '段彩' });
  const hasBtn = await gb.waitFor({ timeout: 20000 }).then(() => true, () => false);
  check('GRID_05M.xyz: 点群に「段彩」', hasBtn);
  if (hasBtn) {
    await gb.click();
    const ok = await page.waitForFunction(() => { const i = document.querySelector('#view-points .gv-wrap .pv-info'); return i && /100 列 × 80 行/.test(i.textContent); }, null, { timeout: 20000 }).then(() => true, () => false);
    check('GRID_05M.xyz: 段彩の図に替わる', ok);
    await shot(page, 'grid-xyz-2d.png');
    await page.locator('#view-points .gv-wrap .pv-tools button', { hasText: '点群' }).click();
    const back = await page.waitForFunction(() => !!document.querySelector('#view-points .pv-canvas') && !document.querySelector('#view-points .gv-wrap'), null, { timeout: 20000 }).then(() => true, () => false);
    check('GRID_05M.xyz: 点群に戻る', back);
  }
  // 地図に重ねる (X Y Z の文字から開く。座標系が書かれていないので第 9 系を選ぶ。.prj の付いた asc は自動で第 9 系)
  await page.evaluate(x => window.EDelivViewer.jumpToFileName(x), 'GRID_05M.txt');
  await page.waitForFunction(() => document.querySelector('.gv-wrap .pv-info'), null, { timeout: 20000 });
  await page.waitForTimeout(500);
  await page.keyboard.press('g');
  await page.waitForFunction(() => document.querySelectorAll('#view-geo .go-list .go-item').length >= 3, null, { timeout: 15000 }).catch(() => {});
  const sel = page.locator('#view-geo .gm-bar select');
  if (await sel.count()) {
    await page.waitForTimeout(2000);
    await sel.selectOption('9');
    await page.waitForTimeout(2500);
    const st = await page.evaluate(() => [...document.querySelectorAll('#view-geo .go-item')].map(x => x.textContent + (x.querySelector('.go-zoom') ? ' ⌖' : '')));
    const drawn = st.filter(x => x.endsWith('⌖')).length;
    check('地図に 3 つのグリッドデータを重ねる', drawn === 3, JSON.stringify(st));
    await page.evaluate(() => document.querySelector('#view-geo .gm-bar button').click());   // 全体
    await page.waitForTimeout(800);
    await shot(page, 'grid-map.png');
  } else check('地図を開く', false);
  await page.keyboard.press('Escape');
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて通りました');
process.exit(errors.length ? 1 : 0);
