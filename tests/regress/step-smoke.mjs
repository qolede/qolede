// 【追加 0.756】STEP・IGES・BREP の煙試験: 見本を開いて 3D が描かれること、部品の木と光り、起動時に wasm を読まないこと、
// 読めないファイル・SXF の P21 を .stp にしたもの・3D の STEP を .p21 にしたものの扱いを確かめる。
//   node tests/regress/step-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ] [STEP などの見本のフォルダ。各ファイルの結果を一覧にする]
// 見本は npm の @sunbox/occt-import-js (【変更 0.1127】) に付く試験用のファイル (node_modules/@sunbox/occt-import-js/test/testfiles)。
// ブラウザは Edge。QD_CHROMIUM に実行ファイルを指すと、それを使う (Edge の無い所で)。
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
// 【変更 0.1012】0.982 から表示の形のボタン (#text-mode-*) は操作盤の「整形 ▾」の中に入り、見えないまま押せなかった。押すのは要素の click() で行う
import { chromium } from 'playwright-core';

const html = process.argv[2], shots = process.argv[3], dir = process.argv[4];
const T = 'node_modules/@sunbox/occt-import-js/test/testfiles/';
const rd = f => fs.readFileSync(T + f);
const sxfHead = "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 feature_mode'),'2;1');\nFILE_NAME('a.p21','2026-01-01',(''),(''),'','','');\nFILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n";
const files = [
  ['cube.stp', rd('cube-10x10mm/Cube 10x10.stp')],
  ['as1_pe_203.stp', rd('cax-if/as1_pe_203.stp')],
  ['dm1-oc-214.stp', rd('cax-if/dm1-oc-214.stp')],
  ['cube.igs', rd('cube-10x10mm/Cube 10x10.igs')],
  ['as1.brep', rd('cax-if-brep/as1_pe_203.brep')],
  ['ap214.p21', rd('cax-if/dm1-oc-214.stp')],
  ['broken.stp', Buffer.from('ISO-10303-21;\nHEADER;\nFILE_SCHEMA((\'AUTOMOTIVE_DESIGN\'));\nENDSEC;\nDATA;\n#1=FOO();\nENDSEC;\nEND-ISO-10303-21;\n')],
  ['sxf.stp', Buffer.from(sxfHead)],
  ['plain.txt', Buffer.from('文字')],
];
if (dir) for (const f of fs.readdirSync(dir).sort()) if (/\.(stp|step|igs|iges|brep|brp)$/i.test(f)) files.push([f, fs.readFileSync(path.join(dir, f))]);
const data = files.map(f => f[1].toString('base64')), names = files.map(f => f[0]);
if (shots) fs.mkdirSync(shots, { recursive: true });
const exe = process.env.QD_BROWSER || process.env.QD_CHROMIUM;   // 【変更 0.1012】ほかの煙試験と同じ QD_BROWSER も見る (QD_CHROMIUM は前からの名前)
const browser = await chromium.launch({ ...(exe ? { executablePath: exe } : { channel: 'msedge' }), headless: true, args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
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
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'STEP', async *values() {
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
  const done = /三角形 ・|読み取れませんでした|SXF の図面|IFC \(|大きすぎる|WebGL2/;
  const open = async n => {
    await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), n);
    await page.waitForFunction(re => { const w = document.querySelector('#view-md .ifc-gl-info') || document.querySelector('#view-md .ifc-msg'); return w && new RegExp(re).test(w.textContent); }, done.source, { timeout: 120000 });
    await page.waitForTimeout(300);
    return page.locator('#view-md .ifc-wrap').innerText();
  };
  const painted = () => page.evaluate(() => {
    const c = document.querySelector('#view-md .ifc-gl canvas');
    if (!c) return { share: 0, orange: 0 };
    const g = c.getContext('webgl2'), w = c.width, h = c.height, px = new Uint8Array(w * h * 4);
    g.readPixels(0, 0, w, h, g.RGBA, g.UNSIGNED_BYTE, px);
    let n = 0, orange = 0;
    for (let i = 0; i < px.length; i += 4) {
      if (px[i] !== px[0] || px[i + 1] !== px[1] || px[i + 2] !== px[2]) n++;
      if (px[i] > 180 && px[i + 1] > 90 && px[i + 1] < 190 && px[i + 2] < 90) orange++;
    }
    return { share: n / (w * h), orange };
  });
  const shot = async n => { if (shots) await page.screenshot({ path: path.join(shots, n + '.png') }); };

  await page.evaluate(() => window.EDelivViewer.jumpToFileName('plain.txt'));
  await page.waitForTimeout(500);
  check('文字のファイルでは STEP の 3D を出さない', await page.evaluate(() => !document.querySelector('#view-md .ifc-wrap')));

  let t = await open('cube.stp');
  check('立方体 (STEP) は 12 三角形', /1 部品 ・ 12 三角形/.test(t), t.split('\n').find(l => /三角形/.test(l)) || '');
  check('立方体が描かれる', (await painted()).share > 0.01);
  check('外形 10 mm', /10 mm × 10 mm × 10 mm/.test(await page.locator('#view-md .ifc-side').innerText()));
  check('ボタンは 3D・部品', (await page.evaluate(() => document.getElementById('text-mode-draw').textContent || '')).includes('3D・部品'));
  await shot('step-cube');

  t = await open('as1_pe_203.stp');
  check('組み立て (AP203) は 18 部品', /18 部品 ・ 3,848 三角形/.test(t));
  check('木に組み立ての名前', /AS1_PE_ASM/.test(await page.locator('#view-md .ifc-tree').innerText()) && /ROD_ASM/.test(await page.locator('#view-md .ifc-tree').innerText()));
  await page.locator('#view-md .ifc-tree .ifc-name', { hasText: 'ROD_ASM' }).first().click();
  await page.waitForTimeout(300);
  check('木で選ぶと 3D が光る', (await painted()).orange > 50);
  check('選んだ部品の数', /部品の数\s*3/.test(await page.locator('#view-md .ifc-side').innerText()));
  await page.locator('#view-md .ifc-bar button', { hasText: '選んだ部品へ寄る' }).click();
  await page.waitForTimeout(300);
  await shot('step-assembly-select');
  await page.locator('#view-md .ifc-bar button', { hasText: '全体を見る' }).click();
  await page.locator('#view-md .ifc-bar button', { hasText: '概要' }).click();
  await page.waitForTimeout(300);
  // 3D の真ん中をクリックすると木で選ばれる
  const c = await page.locator('#view-md .ifc-gl canvas').boundingBox();
  await page.mouse.click(c.x + c.width / 2, c.y + c.height / 2);
  await page.waitForTimeout(300);
  check('3D でクリックすると木で選ばれる', await page.evaluate(() => !!document.querySelector('#view-md .ifc-sel')));
  await shot('step-assembly');

  t = await open('dm1-oc-214.stp');
  check('AP214 (色つき) が描かれる', /7 部品/.test(t) && (await painted()).share > 0.01);
  await shot('step-ap214');
  t = await open('cube.igs');
  check('IGES の立方体は 12 三角形', /12 三角形/.test(t));
  t = await open('as1.brep');
  check('BREP は 18 部品', /18 部品/.test(t));
  check('BREP の寸法に mm・m を付けない', !/\d\s*(mm|m)\b/.test((await page.locator('#view-md .ifc-side').innerText()).split('\n').filter(l => /外形/.test(l)).join(' ')));
  t = await open('ap214.p21');
  check('3D の STEP を .p21 にしたものも 3D で', /7 部品/.test(t));
  t = await open('broken.stp');
  check('壊れた STEP は読み取れないと出す', /STEP ファイルを読み取れませんでした/.test(t));
  t = await open('sxf.stp');
  check('SXF の P21 を .stp にしたものは案内', /SXF の図面/.test(t));
  await page.evaluate(id => document.getElementById(id).click(), 'text-mode-text');
  await page.waitForTimeout(300);
  check('文字に移ると 3D を片付ける', await page.evaluate(() => !document.querySelector('#view-md .ifc-gl')));

  for (const n of names.slice(9)) {
    const t0 = Date.now();
    t = await open(n);
    console.log('   ' + n + ': ' + (t.split('\n').find(l => /三角形|読み取れません|大きすぎる/.test(l)) || '?') + ' (' + ((Date.now() - t0) / 1000).toFixed(1) + ' 秒)');
    await shot('file-' + n.replace(/[^\w.-]/g, '_'));
  }
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて ok');
process.exit(errors.length ? 1 : 0);
