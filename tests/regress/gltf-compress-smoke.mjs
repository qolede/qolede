// 【追加 0.1423】glTF の圧縮 (meshopt 0.1422・Draco 0.1423) の煙試験: 組み立てた HTML の 3D メッシュの Worker の中で、
// 同梱の meshoptimizer と Draco の部品が動き、圧縮なしと同じ数の三角形が出ることを確かめる。
//   node tests/regress/gltf-compress-smoke.mjs <Qolede0NNN.html> [画面を撮るフォルダ]
// 見本は tests/fixtures/mesh/sphere2-*.glb。ブラウザは Edge。QD_BROWSER に実行ファイルを指すと、それを使う。
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], shots = process.argv[3];
const files = ['plain', 'meshopt', 'draco'].map(n => ['sphere2-' + n + '.glb', fs.readFileSync('tests/fixtures/mesh/sphere2-' + n + '.glb')]);
const data = files.map(f => f[1].toString('base64')), names = files.map(f => f[0]);
if (shots) fs.mkdirSync(shots, { recursive: true });
const exe = process.env.QD_BROWSER || process.env.QD_CHROMIUM;
const browser = await chromium.launch({ ...(exe ? { executablePath: exe } : { channel: 'msedge' }), headless: true, args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  page.on('console', m => { if (m.type() === 'error' && !/blob:/.test(m.text())) check('コンソールのエラー', false, m.text().slice(0, 200)); });
  await page.exposeFunction('__qdRead', i => data[i]);
  await page.addInitScript(names => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'GLTF', async *values() {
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
  const open = async n => {
    await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), n);
    await page.waitForFunction(() => { const w = document.querySelector('#view-md .ifc-gl-info') || document.querySelector('#view-md .ifc-msg'); return w && /三角形|読み取れ|描けるもの/.test(w.textContent); }, null, { timeout: 60000 });
    await page.waitForTimeout(300);
    if (shots) await page.screenshot({ path: path.join(shots, n + '.png') });
    return page.locator('#view-md .ifc-wrap').innerText();
  };
  const tris = t => Number((/([\d,]+) 三角形/.exec(t) || [, '0'])[1].replaceAll(',', ''));
  const a = tris(await open(names[0]));
  check('圧縮なし', a === 1536, String(a));
  const t1 = await open(names[1]);
  check('meshopt は圧縮なしと同じ三角形の数', tris(t1) === a, String(tris(t1)));
  check('meshopt で読めないの知らせが出ない', !/meshopt/.test(t1));
  const t2 = await open(names[2]);
  check('Draco は潰れた三角形を除いた数 (1490)', tris(t2) === 1490, String(tris(t2)));
  check('Draco で読めないの知らせが出ない', !/Draco/.test(t2), t2.split('\n').filter(l => /Draco/.test(l)).join(' / '));
} finally {
  await browser.close();
}
if (errors.length) { console.log('失敗 ' + errors.length + ' 件'); process.exit(1); }
console.log('すべて ok');
