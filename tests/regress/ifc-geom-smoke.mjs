// 【追加 0.590】IFC の形状の煙試験: 見本を開いて、3D が描かれること、木とクリックの連動、起動時に wasm を読まないこと、知らせを確かめる。
//   node tests/regress/ifc-geom-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ] [IFC の見本のフォルダ。各ファイルの結果を一覧にする]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
// 【変更 0.1012】0.982 から表示の形のボタン (#text-mode-*) は操作盤の「整形 ▾」の中に入り、見えないまま押せなかった。押すのは要素の click() で行う
import { chromium } from 'playwright-core';
import { IFC_GEOM_TEXT } from '../fixtures/ifc-geom-make.mjs';

const html = process.argv[2], shots = process.argv[3], dir = process.argv[4];
const files = [['geom.ifc', Buffer.from(IFC_GEOM_TEXT)], ['plain.txt', Buffer.from('文字')]];
if (dir) for (const f of fs.readdirSync(dir).sort()) if (/\.ifc$/i.test(f)) files.push([f, fs.readFileSync(path.join(dir, f))]);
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
    window.__wasmN = 0;
    const inst = WebAssembly.instantiate;
    WebAssembly.instantiate = function (b, i) { if (i && i.env && (b.byteLength > 1000000 || b.length > 1000000)) window.__wasmN++; return inst.apply(this, arguments); };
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
  const info = () => page.locator('#view-md .ifc-gl-info').innerText();
  const open = async n => {
    await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), n);
    await page.waitForFunction(() => { const i = document.querySelector('#view-md .ifc-gl-info'); return i && /三角形|形状を持つ物がありません|読み取れません/.test(i.textContent); }, null, { timeout: 120000 });
    await page.waitForTimeout(150);
  };
  // 背景と違う色の画素の割合 (描けているか)
  const painted = () => page.evaluate(() => {
    const c = document.querySelector('#view-md .ifc-gl canvas');
    const g = c.getContext('webgl2'), w = c.width, h = c.height, px = new Uint8Array(w * h * 4);
    g.readPixels(0, 0, w, h, g.RGBA, g.UNSIGNED_BYTE, px);
    let n = 0, red = 0, orange = 0;
    for (let i = 0; i < px.length; i += 4) {
      if (px[i] !== px[0] || px[i + 1] !== px[1] || px[i + 2] !== px[2]) n++;
      if (px[i] > 80 && px[i + 1] < 30 && px[i + 2] < 30) red++;
      if (px[i] > 180 && px[i + 1] > 90 && px[i + 1] < 190 && px[i + 2] < 90) orange++;
    }
    return { share: n / (w * h), red, orange };
  });
  const redraw = () => page.waitForTimeout(250);

  check('開く前に wasm を読まない', await page.evaluate(() => window.__wasmN === 0));
  await page.evaluate(() => window.EDelivViewer.jumpToFileName('plain.txt'));
  await page.waitForTimeout(500);
  check('文字のファイルで wasm を読まない', await page.evaluate(() => window.__wasmN === 0));

  await open('geom.ifc');
  // 【変更 0.3981】形の取り出しは Worker で回すので、本体では wasm を起こさない (0.3961 までは 1)
  check('IFC を開いても本体では wasm を起こさない (Worker で)', await page.evaluate(() => window.__wasmN === 0));
  const i1 = await info();
  check('2 物を描いた', /^2 物/.test(i1), i1);
  await redraw();
  const p1 = await painted();
  check('3D に絵が出る', p1.share > 0.01 && p1.red > 50, JSON.stringify(p1));
  // 【変更 0.4021】知らせは IfcOpenShell で取り直した後に出る (0.1128 から)。0.1127 までの形のまま、取り直しの途中で見ていたので NG だった
  await page.waitForFunction(() => !/取り直しています/.test(document.querySelector('#view-md .ifc-gl-info')?.textContent || ''), null, { timeout: 120000 });
  const note = await page.evaluate(() => document.getElementById('text-note').textContent);
  check('面にならない物を知らせる', /面にできなかった物が 1 件/.test(note) && /IfcColumn/.test(note), note);
  check('開口の注記', /開口の切り抜き/.test(note));
  if (shots) await page.screenshot({ path: path.join(shots, 'geom-1.png') });

  // 木 → 3D
  await page.locator('#view-md .ifc-tree .ifc-n[data-id="14"] > .ifc-h .ifc-tg').click();
  await redraw();
  await page.locator('#view-md .ifc-tree .ifc-n[data-id="20"] > .ifc-h .ifc-name').click();
  await redraw();
  const p2 = await painted();
  check('木で選ぶと光る', p2.orange > 50 && p2.red < p1.red, JSON.stringify(p2));
  if (shots) await page.screenshot({ path: path.join(shots, 'geom-2.png') });
  await page.locator('#view-md .ifc-bar button', { hasText: '選んだ物へ寄る' }).click();
  await redraw();
  const p3 = await painted();
  check('寄ると大きく写る', p3.share > p2.share, p3.share + ' > ' + p2.share);
  await page.locator('#view-md .ifc-bar button', { hasText: '全体を見る' }).click();
  await redraw();
  // 面の無い物
  await page.locator('#view-md .ifc-tree .ifc-n[data-id="40"] > .ifc-h .ifc-name').click();
  await redraw();
  check('面の無い物は属性に書く', /面にできませんでした/.test(await page.locator('#view-md .ifc-side').innerText()));
  check('面の無い物では光らない', (await painted()).orange < 5);
  // 3D → 木: 赤い画素の所をクリックする
  const at = await page.evaluate(() => {
    const c = document.querySelector('#view-md .ifc-gl canvas'), r = c.getBoundingClientRect();
    const g = c.getContext('webgl2'), w = c.width, h = c.height, px = new Uint8Array(w * h * 4), dpr = devicePixelRatio;
    g.readPixels(0, 0, w, h, g.RGBA, g.UNSIGNED_BYTE, px);
    const hits = [];   // 縁の画素はアンチエイリアスで裏の描画と 1 画素ずれるので、赤い画素の真ん中を押す
    for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) { const i = (y * w + x) * 4; if (px[i] > 80 && px[i + 1] < 30 && px[i + 2] < 30) hits.push([r.left + x / dpr, r.top + (h - 1 - y) / dpr]); }
    return hits.length ? hits[hits.length >> 1] : null;
  });
  if (at) {
    await page.mouse.click(at[0], at[1]);
    await redraw();
    check('3D でクリックすると木で選ばれる', await page.evaluate(() => document.querySelector('#view-md .ifc-sel')?.dataset.id) === '20');
  } else check('赤い壁が見つかる', false);
  // ドラッグで回しても選択は変わらない
  const c0 = await page.locator('#view-md .ifc-gl canvas').boundingBox();
  await page.mouse.move(c0.x + 100, c0.y + 100); await page.mouse.down(); await page.mouse.move(c0.x + 260, c0.y + 160, { steps: 4 }); await page.mouse.up();
  await redraw();
  check('ドラッグで選択が動かない', await page.evaluate(() => document.querySelector('#view-md .ifc-sel')?.dataset.id) === '20');
  // 文字へ移って戻る (後片付け)
  await page.evaluate(id => document.getElementById(id).click(), 'text-mode-text');
  await page.waitForTimeout(300);
  check('文字に移ると 3D を片付ける', await page.evaluate(() => !document.querySelector('#view-md .ifc-gl')));
  await page.evaluate(id => document.getElementById(id).click(), 'text-mode-draw');
  await page.waitForFunction(() => /三角形/.test(document.querySelector('#view-md .ifc-gl-info')?.textContent || ''), null, { timeout: 20000 });
  check('戻ると描き直す', true);

  // 見本のフォルダ
  if (dir) {
    const rows = [];
    for (const n of names.slice(2)) {
      await open(n);
      await redraw();
      // 【追加 0.4361】見本の一覧も IfcOpenShell の取り直しが終わってから書く (0.4341 までは取り直しの途中の「取り直しています…」と、
      //   取り直す前の知らせ・物の数を書くことがあり、同じ版でも回ごとに一覧が違った)。待ちきれなければその時の様子を書く
      await page.waitForFunction(() => !/取り直しています/.test(document.querySelector('#view-md .ifc-gl-info')?.textContent || ''), null, { timeout: 120000 }).catch(() => {});
      const r = await page.evaluate(() => {
        const t = document.querySelector('#view-md .ifc-gl-info').textContent;
        return { info: t.split(' ・ ドラッグ')[0], note: document.getElementById('text-note').textContent };
      });
      const canvas = await page.locator('#view-md .ifc-gl canvas').count();
      const p = canvas ? await painted() : { share: 0 };
      rows.push({ file: n, ...r, share: +p.share.toFixed(4) });
      if (shots && /sectioned|fixed-ref|linear-place|segmented|Infra-Bridge|Infra-Road|Infra-Rail|Building-Arch|Building-Hvac/.test(n)) await page.screenshot({ path: path.join(shots, n.replace(/\.ifc$/i, '') + '.png') });
    }
    fs.writeFileSync(path.join(shots || '.', 'samples.json'), JSON.stringify(rows, null, 1));
    for (const r of rows) console.log('  ', r.file, '|', r.info, '|', r.share, '|', r.note.slice(0, 160));
    check('三角形のある見本はどれも絵が出る', rows.filter(r => /三角形/.test(r.info) && !/^0 物/.test(r.info) && !r.share).length === 0);
  }
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて通りました');
process.exit(errors.length ? 1 : 0);
