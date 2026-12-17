// 【追加 0.575】平面直角の GML・KMZ・SAF・ラスタの枠・3D PDF の案内の煙試験。見本は tests/fixtures/fmt。
//   node tests/regress/fmt-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
// 外へは繋がない (地図の画像は読めないが、図形は描ける)。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
// 【変更 0.1012】0.982 から表示の形のボタン (#text-mode-*) は操作盤の「整形 ▾」の中に入り、見えないまま押せなかった。押すのは要素の click() で行う
import { chromium } from 'playwright-core';

const html = process.argv[2], shots = process.argv[3];
if (shots) fs.mkdirSync(shots, { recursive: true });
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/fmt');
// 【追加 0.1131】見本 (リポジトリに入れない) を毎回作り直す。0.1130 までは前に作ったものを使い、作り方を直しても古いまま比べていた
await import('../fixtures/fmt-make.mjs');
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };

const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', locale: 'ja-JP' });
await ctx.route(/^https?:/, r => r.abort());
const page = await ctx.newPage();
page.on('pageerror', e => check('ページのエラー', false, e.message));
// フォルダを選ぶ画面の代わりに見本のフォルダを渡す (points-smoke と同じ)
const names = fs.readdirSync(dir), data = names.map(n => fs.readFileSync(path.join(dir, n)).toString('base64'));
// 【追加 0.576】JPEG のラスタの見本は、その場でブラウザーに作らせる
const jpg = await (async () => { const p = await ctx.newPage(); const u = await p.evaluate(() => { const c = document.createElement('canvas'); c.width = 80; c.height = 60; const g = c.getContext('2d'); g.fillStyle = '#c03020'; g.fillRect(0, 0, 80, 60); return c.toDataURL('image/jpeg'); }); await p.close(); return u.split(',')[1]; })();
const jp21 = fs.readFileSync(path.join(dir, 'raster.p21'), 'latin1').replaceAll('R0001.TIF', 'P0001.JPG');
names.push('P0001.JPG', 'photo.p21'); data.push(jpg, Buffer.from(jp21, 'latin1').toString('base64'));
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
await page.locator('#folder-btn').first().click({ timeout: 3000 });
await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
await page.waitForTimeout(1500);
const openFile = async (name) => {
  await page.getByText(name, { exact: true }).first().click();
  await page.waitForTimeout(1200);
};
const attr = () => page.locator('#overlay-attr').evaluate(e => e.textContent || '');
const shot = async (n) => { if (shots) await page.screenshot({ path: path.join(shots, n + '.png') }); };

// 1. .xml の GML に「地図」の帯が出て、系を自動で決めて描く
await openFile('CL01B3001.XML');
check('.xml の GML に地図のボタン', await page.evaluate(() => !document.getElementById('text-mode-map').hidden));
await page.evaluate(id => document.getElementById(id).click(), 'text-mode-map');
await page.waitForTimeout(800);
check('系を自動で決めて描く', (await page.locator('#view-md .gm-info').textContent() || '').includes('2 件'));
check('系の欄に第 9 系', (await page.locator('#view-md .gm-bar select option').first().textContent() || '').includes('第 9 系'));
await shot('gml-xml');
// 2. 系が分からないときは選ぶ。X↔Y も出る
await openFile('plane-nosrs.gml');
check('系を選んでくださいの知らせ', (await page.locator('#view-md').textContent() || '').includes('平面直角座標系を選んでください'));
await page.locator('#view-md .gm-bar select').selectOption('9');
await page.waitForTimeout(500);
check('系を選ぶと描く', (await page.locator('#view-md .gm-info').textContent() || '').includes('2 件'));
await page.locator('#view-md .gm-bar input[type=checkbox]').check();
await page.waitForTimeout(500);
check('X↔Y で描き直す', await page.locator('#view-md .gm-bar input[type=checkbox]').isChecked());
await shot('gml-pick');
// 3. KMZ
await openFile('min.kmz');
check('KMZ を地図で描く', (await page.locator('#view-md .gm-info').textContent() || '').includes('1 件'));
await page.evaluate(id => document.getElementById(id).click(), 'text-mode-table');
await page.waitForTimeout(500);
check('KMZ を木で見る', (await page.locator('#view-md').textContent() || '').includes('Placemark'));
await page.evaluate(id => document.getElementById(id).click(), 'text-mode-map');
// 4. SAF は木、図面は属性の欄に SXF 属性とラスタ
await openFile('raster.saf');
await page.waitForTimeout(300);
check('SAF を木で見る', (await page.locator('#view-md').textContent() || '').includes('SxfAttributeXML'));
await openFile('raster.p21');
await page.waitForTimeout(800);
const a = await attr();
check('属性の欄に SXF 属性', a.includes('SXF 属性') && a.includes('属性セット 2 件') && a.includes('計画設計'), a.slice(-160));
check('属性の欄にラスタの枚数と理由', a.includes('2 枚中 1 枚を表示') && a.includes('R0002.TIF') && a.includes('見つかりません'), a.slice(-90));
const blue = await page.evaluate(() => {
  const c = document.getElementById('view-cad-drawing'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i + 2] - d[i] > 60 && d[i + 2] - d[i + 1] > 60) n++;   // 細い線は地の色と混ざるので、青の強さで数える
  return n;
});
check('見つからない 1 枚は青い枠', blue > 100, blue + ' 画素');
// 左の枠 (R0001.TIF) の中: 黒い四角が線の色で描かれ、四隅の地は透ける。枠は青くない
const inks = await page.evaluate(() => {
  const r = window.currentCadRenderer, c = r.canvas, g = c.getContext('2d'), k = c.width / c.clientWidth;
  const at = (x, y) => { const p = r.toScreen(x, y), d = g.getImageData(Math.round(p[0] * k), Math.round(p[1] * k), 1, 1).data; return [d[0], d[1], d[2]]; };
  // 枠は x 20〜100、y 20〜80。画像の 4〜11 列 → 真ん中あたりが黒、隅は地 (図面の線は対角に走るので避ける)
  return { center: at(55, 45), corner: at(95, 25), edge: at(20, 50) };
});
check('モノクロの図形は線の色で描く', Math.max(...inks.center) < 130, JSON.stringify(inks.center));
check('地の部分は透ける', Math.min(...inks.corner) > 230, JSON.stringify(inks.corner));
check('描けたラスタの枠は青くない', !(inks.edge[2] - inks.edge[0] > 60), JSON.stringify(inks.edge));
await shot('raster');
// 印刷でも描く (印刷の SVG に画像が入る)
await page.evaluate(() => { window.print = () => { window.__printed = !!document.querySelector('#print-root svg image[href^="data:image/png"]'); }; });
await page.keyboard.press('Control+p');
await page.waitForTimeout(600);
await page.locator('#print-pop button', { hasText: '印刷' }).last().click({ timeout: 5000 }).catch(e => console.log('印刷のボタン: ' + e.message.split('\n')[0]));
await page.waitForTimeout(1200);
check('印刷の SVG に画像が入る', await page.evaluate(() => window.__printed === true));
await page.keyboard.press('Escape');
// 【追加 0.579】小さな 2 値の画像を大きく拡大しても、画素の境目が崩れない (画面と印刷)
await openFile('crisp.p21');
await page.waitForTimeout(1000);
const edge = await page.evaluate(() => {
  const r = window.currentCadRenderer, c = r.canvas, k = c.width / c.clientWidth, g = c.getContext('2d');
  const a = r.toScreen(10, 90), b = r.toScreen(170, 90), y = Math.round(a[1] * k), x0 = Math.round(a[0] * k) + 2, x1 = Math.round(b[0] * k) - 2;
  const d = g.getImageData(x0, y, x1 - x0, 1).data;
  let gray = 0, black = 0;
  for (let i = 0; i < d.length; i += 4) { if (d[i] < 40) black++; else if (d[i] < 215) gray++; }
  return { gray, black, w: x1 - x0 };
});
check('拡大しても境目に灰色が出ない', edge.gray <= 2 && edge.black > edge.w / 3, JSON.stringify(edge));
await shot('crisp');
await page.evaluate(() => { window.__printed = null; window.print = () => { const m = document.querySelector('#print-root svg image'); window.__printed = m ? m.getAttribute('style') : ''; }; });
await page.keyboard.press('Control+p');
await page.waitForTimeout(600);
await page.locator('#print-pop button', { hasText: '印刷' }).last().click({ timeout: 5000 }).catch(e => console.log('印刷のボタン: ' + e.message.split('\n')[0]));
await page.waitForTimeout(1200);
check('印刷も補間なし', (await page.evaluate(() => window.__printed || '')).includes('pixelated'));
await page.keyboard.press('Escape');
// 5. JPEG のラスタ
await openFile('photo.p21');
await page.waitForTimeout(1000);
const jc = await page.evaluate(() => { const r = window.currentCadRenderer, c = r.canvas, k = c.width / c.clientWidth, p = r.toScreen(95, 25), d = c.getContext('2d').getImageData(Math.round(p[0] * k), Math.round(p[1] * k), 1, 1).data; return [d[0], d[1], d[2]]; });
check('JPEG のラスタを描く', jc[0] > 150 && jc[1] < 90 && jc[2] < 80, JSON.stringify(jc));
await shot('raster-jpeg');
// 【追加 0.578】図面表題が属性の欄に出る (SFC と AP202 の P21)。表題の無い図面には出さない
check('表題の無い図面には出さない', !(await attr()).includes('表題 '));
await openFile('title.sfc');
await page.waitForTimeout(800);
const ts = await attr();
await shot('title-sfc');
check('SFC の表題', ['表題 工事名 橋工事', '表題 図面名 平面図', '表題 図面番号 3 / 5', '表題 尺度 1:500', '表題 年月日 2024年12月25日', '表題 会社名 KOU', '表題 事務所名 OTSU'].every(s => ts.includes(s)), ts.slice(-220));
await openFile('title.p21');
await page.waitForTimeout(800);
const tp = await attr();
await shot('title-p21');
check('P21 の表題', ['表題 図面名 平面図', '表題 工事名 橋工事', '表題 事業名 道路', '表題 契約区分 工事', '表題 尺度 1:500', '表題 年月日 2024年12月25日', '表題 会社名 甲社', '表題 事務所名 乙事務所'].every(s => tp.includes(s)), tp.slice(-220));
// 6. 3D PDF の案内
await openFile('model3d.pdf');
await page.waitForTimeout(800);
check('3D PDF の案内', (await attr()).includes('3D モデル'));
await shot('pdf3d');
await openFile('plain.pdf');
await page.waitForTimeout(500);
check('普通の PDF には出さない', !(await attr()).includes('3D モデル'));

await browser.close();
console.log(errors.length ? 'NG ' + errors.length + ' 件: ' + errors.join('、') : 'エラーなし');
process.exit(errors.length ? 1 : 0);
