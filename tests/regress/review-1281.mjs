// 【追加 0.1281】16 回目のコード全体レビューの R3・R4 を Chrome で確かめる (見本は中で作る)。
//   node tests/regress/review-1281.mjs <HTML>
// R4: SIMA の D00 の 2 つ目の欄が画地番号のファイルで「構成点の数が違う」を出さない (構成点の数のファイルで違う画地は今までどおり出す)
// R3: 壊れた数の glTF を開いても止まらず、ページの例外が出ない
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = path.resolve(process.argv[2]);
const browser = await chromium.launch({ executablePath: process.env.QD_BROWSER || undefined });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ja-JP' });
await ctx.route(/^https?:/, r => r.abort());
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push(String(e.message || e)));
await page.addInitScript(() => {
  const pts = 'A00,\nA01,1,P1,0,0,0,\nA01,2,P2,0,10,0,\nA01,3,P3,10,10,0,\nA01,4,P4,10,0,0,\nA99,\n';
  const parcel = (no, name) => 'D00,' + no + ',' + name + ',1,\nB01,1,P1,\nB01,2,P2,\nB01,3,P3,\nB01,4,P4,\nD99,\n';
  const gltf = JSON.stringify({ asset: { version: '2.0' }, buffers: [{ byteLength: 36, uri: 'data:application/octet-stream;base64,' + btoa(String.fromCharCode(...new Uint8Array(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer))) }],
    bufferViews: [{ buffer: 0, byteLength: 36 }], accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }, { bufferView: 0, componentType: 5126, count: 500000000, type: 'VEC3' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }, { primitives: [{ attributes: { POSITION: 1 } }] }], nodes: [{ mesh: 0 }, { mesh: 1 }], scenes: [{ nodes: [0, 1] }], scene: 0 });
  const files = [['KANCHI.SIM', 'G00,01,,\n' + pts + parcel(103, '135-1') + parcel(104, '135-2')], ['KOSU.SIM', 'G00,01,,\n' + pts + parcel(4, 'A') + parcel(5, 'B')], ['BAD.GLTF', gltf]];
  window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'R1281', async *values() {
    for (const [n, t] of files) yield { kind: 'file', name: n, getFile: async () => new File([t], n, { lastModified: 0 }) };
  } });
});
await page.goto(pathToFileURL(html).href, { waitUntil: 'load' });
await page.locator('#folder-btn').click();
await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
await page.waitForTimeout(1500);
let bad = 0;
const ok = (cond, what) => { console.log((cond ? '  ok ' : '  NG ') + what); if (!cond) bad++; };
const attrOf = async (name) => {
  await page.locator('#sidebar').getByText(name).first().click();
  await page.waitForFunction(x => { const r = window.currentCadRenderer; return r && r.fileData && r.fileData.name === x && r.simaState; }, name, { timeout: 15000 });
  await page.waitForFunction(() => /画地/.test(document.getElementById('overlay-attr').textContent), null, { timeout: 15000 });
  return page.evaluate(() => document.getElementById('overlay-attr').textContent);
};
console.log('R4 SIMA の D00');
ok(!/構成点の数と B01 の数が違う/.test(await attrOf('KANCHI.SIM')), '画地番号のファイルで「数が違う」を出さない');
ok(/構成点の数と B01 の数が違う画地が 1/.test(await attrOf('KOSU.SIM')), '構成点の数のファイルで違う画地は出す');
console.log('R3 壊れた数の glTF');
await page.locator('#sidebar').getByText('BAD.GLTF').first().click();
await page.waitForTimeout(6000);
const t = await page.evaluate(() => document.body.innerText || '');
ok(/bad count/.test(t), '壊れた形を飛ばした知らせが出る');

ok(!/allocation failed|Invalid typed array/i.test(t + errors.join()), '英語の確保の失敗が出ない');
ok(errors.length === 0, 'ページの例外が無い (' + errors.join(' / ') + ')');
await browser.close();
console.log(bad ? 'NG ' + bad + ' 件' : 'すべて合格');
process.exit(bad ? 1 : 0);
