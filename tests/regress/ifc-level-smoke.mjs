// 【追加 0.10815】IFC の断面「階」(平面図)・「測点」(線形の横断) の煙試験。
//   node tests/regress/ifc-level-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
//   階を選ぶと上から正射影で見て、高さのつまみで絵が変わること、線形のある IFC で測点を選ぶと線の向きに見て、
//   測点のつまみで位置 (始点からの長さ) と絵が変わること、線形の無い IFC では「測点」を選べないことを確かめる
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { IFC_GEOM_TEXT } from '../fixtures/ifc-geom-make.mjs';
import { IFC_ALIGN_TEXT } from '../fixtures/ifc-align-make.mjs';

const html = process.argv[2], shots = process.argv[3];
const files = [['geom.ifc', Buffer.from(IFC_GEOM_TEXT)], ['align.ifc', Buffer.from(IFC_ALIGN_TEXT)], ['報告書.xdw', Buffer.from([0x60, 0x82, 0x01, 0x0a])]];
const data = files.map(f => f[1].toString('base64')), names = files.map(f => f[0]);
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch({ ...(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER } : { channel: 'msedge' }), headless: true, args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  page.on('console', m => {  if (m.type() === 'error') check('コンソールのエラー', false, m.text().slice(0, 200)); });
  await page.exposeFunction('__qdRead', i => data[i]);
  await page.addInitScript(names => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'IFC', async *values() {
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
  await page.evaluate(() => window.EDelivViewer.jumpToFileName('geom.ifc'));
  await page.waitForFunction(() => { const i = document.querySelector('#view-md .ifc-gl-info'); return i && /三角形/.test(i.textContent); }, null, { timeout: 120000 });
  await page.waitForTimeout(300);
  // 【追加 0.10813】縁の線が Worker から届くのを待つ (届く前と後で絵が変わる)
  await page.waitForFunction(() => Number(document.querySelector('#view-md .ifc-gl canvas')?.dataset.edges) > 0, null, { timeout: 30000 });
  await page.waitForTimeout(200);
  const shot = () => page.evaluate(() => {
    const c = document.querySelector('#view-md .ifc-gl canvas');
    const g = c.getContext('webgl2'), w = c.width, h = c.height, px = new Uint8Array(w * h * 4);
    g.readPixels(0, 0, w, h, g.RGBA, g.UNSIGNED_BYTE, px);
    let n = 0, sum = 0;
    for (let i = 0; i < px.length; i += 4) { if (px[i] !== px[0] || px[i + 1] !== px[1] || px[i + 2] !== px[2]) n++; sum = (sum * 31 + px[i] + px[i + 1] * 3 + px[i + 2] * 7) % 1000000007; }
    return { share: n / (w * h), sum, w, h };
  });
  const panel = page.locator('#view-md .ifc-cut');
  const sel = panel.locator('select').first(), pick = panel.locator('select').nth(1), at = panel.locator('input[type=range]').first();
  const ortho = page.locator('#view-md .ifc-cam label', { hasText: '正射影' }).locator('input');
  const val = () => panel.locator('.ifc-cut-val').innerText();
  const opt = v => sel.locator(`option[value="${v}"]`);
  check('階を選べる・測点は選べない (線形なし)', !(await opt('6').evaluate(o => o.hidden)) && await opt('5').evaluate(o => o.hidden));
  const p0 = await shot();
  await sel.selectOption('6');
  await page.waitForTimeout(800);
  const p1 = await shot();
  const v1 = await val();
  check('階で切ると上から正射影', p1.sum !== p0.sum && await ortho.isChecked() && /^1F: 床から .+ で切り、上から見る$/.test(v1), v1);
  if (shots) await page.screenshot({ path: path.join(shots, 'level-1.png') });
  await at.fill('900');
  await page.waitForTimeout(800);
  const p2 = await shot();
  check('切る高さを変えると絵が変わる', p2.sum !== p1.sum && (await val()) !== v1);
  await sel.selectOption('-1');
  await ortho.uncheck();
  await page.waitForTimeout(300);
  // 線形のある IFC
  await page.evaluate(() => window.EDelivViewer.jumpToFileName('align.ifc'));
  await page.waitForFunction(() => { const i = document.querySelector('#view-md .ifc-gl-info'); return i && /線形/.test(i.textContent); }, null, { timeout: 120000 });
  await page.waitForTimeout(500);
  check('測点を選べる', !(await opt('5').evaluate(o => o.hidden)));
  const q0 = await shot();
  await sel.selectOption('5');
  await page.waitForTimeout(800);
  const q1 = await shot();
  const w1 = await val();
  check('測点で切ると線の向きに正射影', q1.sum !== q0.sum && await ortho.isChecked() && /^測点: 始点から 5[45][.0-9]* \(全長 1(09|10)[.0-9]*\)$/.test(w1), w1);
  if (shots) await page.screenshot({ path: path.join(shots, 'station-1.png') });
  await at.fill('800');
  await page.waitForTimeout(800);
  const q2 = await shot();
  const w2 = await val();
  check('測点を動かすと位置と絵が変わる (道の終わりより先)', q2.sum !== q1.sum && /^測点: 始点から 8[78][.0-9]* /.test(w2), w2 + ' ' + JSON.stringify([q1, q2]));
  if (shots) await page.screenshot({ path: path.join(shots, 'station-2.png') });
} finally { await browser.close(); }
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて ok');
process.exit(errors.length ? 1 : 0);
