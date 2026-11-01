// 【追加 0.575】平面直角の GML・KMZ・SAF・ラスタの枠・3D PDF の案内の煙試験。見本は tests/fixtures/fmt。
//   node tests/regress/fmt-smoke.mjs <Qolédé0NNN.html か dist/index.html> [画面を撮るフォルダ]
// 外へは繋がない (地図の画像は読めないが、図形は描ける)。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], shots = process.argv[3];
if (shots) fs.mkdirSync(shots, { recursive: true });
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/fmt');
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', locale: 'ja-JP' });
await ctx.route(/^https?:/, r => r.abort());
const page = await ctx.newPage();
page.on('pageerror', e => check('ページのエラー', false, e.message));
// フォルダを選ぶ画面の代わりに見本のフォルダを渡す (points-smoke と同じ)
const names = fs.readdirSync(dir), data = names.map(n => fs.readFileSync(path.join(dir, n)).toString('base64'));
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
check('.xml の GML に地図のボタン', await page.locator('#text-mode-map').isVisible());
await page.locator('#text-mode-map').click();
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
await page.locator('#text-mode-table').click();
await page.waitForTimeout(500);
check('KMZ を木で見る', (await page.locator('#view-md').textContent() || '').includes('Placemark'));
await page.locator('#text-mode-map').click();
// 4. SAF は木、図面は属性の欄に SXF 属性とラスタ
await openFile('raster.saf');
await page.waitForTimeout(300);
check('SAF を木で見る', (await page.locator('#view-md').textContent() || '').includes('SxfAttributeXML'));
await openFile('raster.p21');
await page.waitForTimeout(800);
const a = await attr();
check('属性の欄に SXF 属性', a.includes('SXF 属性') && a.includes('属性セット 2 件') && a.includes('計画設計'), a.slice(-160));
check('属性の欄にラスタ', a.includes('ラスタ') && a.includes('2 枚'));
const blue = await page.evaluate(() => {
  const c = document.getElementById('view-cad-drawing'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i + 2] - d[i] > 60 && d[i + 2] - d[i + 1] > 60) n++;   // 細い線は地の色と混ざるので、青の強さで数える
  return n;
});
check('青い枠を描く', blue > 100, blue + ' 画素');
await shot('raster');
// 5. 3D PDF の案内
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
