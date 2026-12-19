// 【追加 0.10811】IFC・3D メッシュの「隠す」の煙試験。
//   node tests/regress/ifc-vis-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
//   IFC: 形のある行に目の印 (●) が出ること、壁の行の印を押すと絵が変わり ○ になり、もう一度押すと元の絵に戻ること、
//   壁を選んで「選んだ物だけ」で絵が変わり「全部出す」で戻ること、隠した物はクリックで選ばないこと、概要の種類の表の印でも隠せること。
//   OBJ (3D メッシュ): 部品の行の印で隠せること
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { IFC_GEOM_TEXT } from '../fixtures/ifc-geom-make.mjs';

const OBJ = ['o 箱A', 'v 0 0 0', 'v 1 0 0', 'v 1 1 0', 'v 0 1 0', 'v 0 0 1', 'v 1 0 1', 'v 1 1 1', 'v 0 1 1',
  'f 1 2 3 4', 'f 5 6 7 8', 'f 1 2 6 5', 'f 2 3 7 6', 'f 3 4 8 7', 'f 4 1 5 8',
  'o 箱B', 'v 2 0 0', 'v 3 0 0', 'v 3 1 0', 'v 2 1 0', 'v 2 0 2', 'v 3 0 2', 'v 3 1 2', 'v 2 1 2',
  'f 9 10 11 12', 'f 13 14 15 16', 'f 9 10 14 13', 'f 10 11 15 14', 'f 11 12 16 15', 'f 12 9 13 16', ''].join('\n');
const html = process.argv[2], shots = process.argv[3];
const files = [['geom.ifc', Buffer.from(IFC_GEOM_TEXT)], ['box.obj', Buffer.from(OBJ)]];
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
  page.on('console', m => { if (m.type() === 'error') check('コンソールのエラー', false, m.text().slice(0, 200)); });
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
    return { share: n / (w * h), sum };
  });
  // 階は閉じているので開く
  await page.locator('#view-md .ifc-n').filter({ has: page.locator(':scope > .ifc-h .ifc-name', { hasText: /^1F$/ }) }).locator(':scope > .ifc-h > .ifc-tg').click();
  await page.waitForTimeout(200);
  const wallRow = page.locator('#view-md .ifc-n').filter({ has: page.locator(':scope > .ifc-h .ifc-name', { hasText: /^Wall$/ }) });
  const wallEye = wallRow.locator(':scope > .ifc-h > .ifc-eye');
  check('壁の行に目の印', await wallEye.innerText() === '●');
  const p0 = await shot();
  await wallEye.click();
  await page.waitForTimeout(300);
  const p1 = await shot();
  check('印を押すと壁が隠れる', p1.sum !== p0.sum && p1.share < p0.share && await wallEye.innerText() === '○', JSON.stringify([p0, p1]));
  check('行は選ばない', !(await wallRow.getAttribute('class')).includes('ifc-sel'));
  const storey = page.locator('#view-md .ifc-n').filter({ has: page.locator(':scope > .ifc-h .ifc-name', { hasText: /^1F$/ }) }).locator(':scope > .ifc-h > .ifc-eye');
  check('親の行は一部を隠した印', await storey.innerText() === '◐');
  check('全部出すのボタンに数', /1 物を隠し中/.test(await page.locator('#view-md .ifc-vis button').nth(2).innerText()));
  if (shots) await page.screenshot({ path: path.join(shots, 'vis-1.png') });
  await wallEye.click();
  await page.waitForTimeout(300);
  check('もう一度押すと戻る', (await shot()).sum === p0.sum);
  await wallRow.locator(':scope > .ifc-h .ifc-name').click();
  await page.waitForTimeout(200);
  await page.locator('#view-md .ifc-vis button', { hasText: '選んだ物だけ' }).click();
  await page.waitForTimeout(300);
  const p2 = await shot();
  check('選んだ物だけで絵が変わる', p2.sum !== p0.sum && p2.share < p0.share, JSON.stringify(p2));
  if (shots) await page.screenshot({ path: path.join(shots, 'vis-2.png') });
  await page.locator('#view-md .ifc-vis button', { hasText: '全部出す' }).click();
  await page.waitForTimeout(300);
  const p3 = await shot();
  // 選んだ物は光るので、選びを外してから比べる
  await page.locator('#view-md .ifc-bar button', { hasText: '概要' }).click();
  await page.waitForTimeout(300);
  check('全部出すで戻る', (await shot()).sum === p0.sum && p3.share === p0.share);
  // 概要の種類の表の印で壁を隠す
  const tyEye = page.locator('#view-md tr[data-ty="IFCWALL"] .ifc-eye');
  check('種類の表に目の印', await tyEye.innerText() === '●');
  await tyEye.click();
  await page.waitForTimeout(300);
  check('種類の表の印で隠れる', (await shot()).sum === p1.sum && await tyEye.innerText() === '○' && await wallEye.innerText() === '○');
  await tyEye.click();
  await page.waitForTimeout(300);
  check('種類の表の印で戻る', (await shot()).sum === p0.sum);
  // 【追加 0.10813】縁の線
  const edge = page.locator('#view-md .ifc-vis label', { hasText: '縁の線' }).locator('input');
  check('縁の線の欄 (最初は描く)', await edge.isChecked());
  if (shots) await page.screenshot({ path: path.join(shots, 'vis-edge.png') });
  await edge.uncheck();
  await page.waitForTimeout(300);
  const pe = await shot();
  check('縁の線を消すと絵が変わる', pe.sum !== p0.sum, JSON.stringify([p0, pe]));
  await edge.check();
  await page.waitForTimeout(300);
  check('縁の線を戻すと同じ絵', (await shot()).sum === p0.sum);
  // OBJ の部品の行
  await page.evaluate(() => window.EDelivViewer.jumpToFileName('box.obj'));
  await page.waitForFunction(() => { const i = document.querySelector('#view-md .ifc-gl-info'); return i && /三角形/.test(i.textContent); }, null, { timeout: 120000 });
  await page.waitForTimeout(300);
  const eyes = page.locator('#view-md .ifc-tree .ifc-eye');
  const q0 = await shot();
  const n = await eyes.count();
  let hit = -1;
  for (let i = 0; i < n; i++) if (/箱B/.test(await page.locator('#view-md .ifc-tree .ifc-h').nth(i).innerText())) hit = i;
  check('メッシュの部品の行に目の印', hit >= 0 && await eyes.nth(hit).innerText() === '●');
  if (hit >= 0) {
    await eyes.nth(hit).click();
    await page.waitForTimeout(300);
    const q1 = await shot();
    check('メッシュの部品を隠せる', q1.sum !== q0.sum && q1.share < q0.share, JSON.stringify([q0, q1]));
    if (shots) await page.screenshot({ path: path.join(shots, 'vis-obj.png') });
  }
} finally { await browser.close(); }
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて ok');
process.exit(errors.length ? 1 : 0);
