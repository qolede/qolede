// 【追加 0.2221】右回転・左回転の煙試験: 写真・PDF (PDFium)・図面・Word・Excel・文字・Markdown・CSV の表・XML の木・LandXML の平面図・
// EPUB を開き、操作盤に回転のボタンが出ているか、右・左に回して角度が変わるか、欄ごと回す表示は右の表示の欄をちょうど埋めるか、
// 次のファイルへ移ると 0 度に戻るか、3D (点群) では出ないかを確かめる。見本はその場で作る (実物の写しではない)。
//   node tests/regress/rotate-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
//   Edge が無いときは QD_BROWSER に Chrome などの実行ファイルを入れる
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { png, vertical } from '../fixtures/epub-make.mjs';
import { formPdf } from '../fixtures/pdf-form-make.mjs';
import { docxWithChart, xlsxWithCharts } from '../fixtures/dml-chart-make.mjs';

const html = process.argv[2], shots = process.argv[3];
if (shots) fs.mkdirSync(shots, { recursive: true });
const B = s => Buffer.from(s, 'utf8');
const dxf = ['0', 'SECTION', '2', 'ENTITIES', '0', 'LINE', '8', '0', '10', '0', '20', '0', '11', '100', '21', '0', '0', 'LINE', '8', '0', '10', '0', '20', '0', '11', '0', '21', '50',
  '0', 'ENDSEC', '0', 'EOF', ''].join('\n');
const landxml = `<?xml version="1.0" encoding="UTF-8"?>
<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2"><Units><Metric linearUnit="meter" areaUnit="squareMeter" volumeUnit="cubicMeter"/></Units>
<CgPoints><CgPoint name="P1">0 0 10</CgPoint><CgPoint name="P2">0 100 11</CgPoint><CgPoint name="P3">50 100 12</CgPoint></CgPoints>
<Alignments><Alignment name="本線" length="100" staStart="0"><CoordGeom><Line staStart="0" length="100"><Start>0 0</Start><End>0 100</End></Line></CoordGeom></Alignment></Alignments></LandXML>
`;
const files = [
  { name: 'a-写真.png', data: png(64, 32, [200, 40, 40]) },
  { name: 'b-報告書.pdf', data: formPdf() },
  { name: 'c-図面.dxf', data: B(dxf) },
  { name: 'd-文書.docx', data: docxWithChart() },
  { name: 'e-表.xlsx', data: xlsxWithCharts() },
  { name: 'f-メモ.txt', data: B('一行目\n二行目\n三行目\n'.repeat(20)) },
  { name: 'g-説明.md', data: B('# 見出し\n\n本文です。\n\n- 一つ目\n- 二つ目\n') },
  { name: 'h-数量.csv', data: B('工種,数量\n掘削,120\n盛土,80\n') },
  { name: 'i-設定.json', data: B('{"名前": "試験", "数": [1, 2, 3]}') },
  { name: 'j-線形.xml', data: B(landxml) },
  { name: 'k-本.epub', data: vertical() },
  { name: 'l-点群.xyz', data: B('0 0 0\n1 0 0\n0 1 0\n1 1 1\n') }
].map(f => ({ name: f.name, b64: Buffer.from(f.data).toString('base64') }));

const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.addInitScript(files => {
    window.showDirectoryPicker = async () => {
      const list = files.map(f => {
        const s = atob(f.b64), u = new Uint8Array(s.length);
        for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
        return new File([u], f.name, { lastModified: 0 });
      });
      return { kind: 'directory', name: 'PC', async *values() { for (const f of list) yield { kind: 'file', name: f.name, getFile: async () => f }; } };
    };
  }, files);
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  const open = async (n, wait = 2500) => { await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), n); await page.waitForTimeout(wait); };
  const shot = async n => { if (shots) await page.screenshot({ path: path.join(shots, n + '.png') }); };
  const st = () => page.evaluate(() => {
    const g = document.getElementById('dock-rot'), dock = document.getElementById('view-dock');
    const turned = document.querySelector('.viewer-element.qd-turn');
    const pane = document.getElementById('content-pane').getBoundingClientRect();
    const r = turned ? turned.getBoundingClientRect() : null;
    return {
      shown: !!g && !g.hidden && (getComputedStyle(g).display !== 'none' || dock.classList.contains('rot-in-menu')),
      deg: document.getElementById('dock-rotdeg').textContent,
      turned: turned ? turned.id + (turned.classList.contains('qd-turn-side') ? ' side' : '') : '',
      // 横に倒した欄の外枠が、右の表示の欄と同じ大きさ・位置か (1 px まで)
      fills: r ? Math.abs(r.left - pane.left) < 1.5 && Math.abs(r.top - pane.top) < 1.5 && Math.abs(r.width - pane.width) < 1.5 && Math.abs(r.height - pane.height) < 1.5 : null
    };
  });
  const rot = async (id) => { await page.click('#' + id); await page.waitForTimeout(500); };
  // [名前, 欄ごと回す欄の id (描き手が回すものは '')]
  const cases = [['a-写真.png', ''], ['b-報告書.pdf', ''], ['c-図面.dxf', ''], ['d-文書.docx', 'view-office'], ['e-表.xlsx', 'view-office'],
    ['f-メモ.txt', 'view-text'], ['g-説明.md', 'view-md'], ['h-数量.csv', 'view-office'], ['i-設定.json', 'view-md'], ['j-線形.xml', 'view-md'], ['k-本.epub', 'view-epub']];
  for (const [name, el] of cases) {
    await open(name);
    let s = await st();
    check(name + ' 回転のボタンが出る', s.shown, JSON.stringify(s));
    check(name + ' 開いたときは 0 度', s.deg === '' && !s.turned, JSON.stringify(s));
    await rot('dock-rotr');
    s = await st();
    check(name + ' 右へ回すと 90°', s.deg === '90°', JSON.stringify(s));
    if (el) check(name + ' 欄ごと横に倒し、表示の欄を埋める', s.turned === el + ' side' && s.fills === true, JSON.stringify(s));
    await shot(name + '-90');
    await rot('dock-rotl'); await rot('dock-rotl');
    s = await st();
    check(name + ' 左へ 2 回で 270°', s.deg === '270°', JSON.stringify(s));
    await rot('dock-rotr');
    s = await st();
    check(name + ' 戻すと 0 度', s.deg === '' && !s.turned, JSON.stringify(s));
    await rot('dock-rotr');   // 回したまま次のファイルへ
  }
  // LandXML の平面図: 回した欄でドラッグすると、指の向きに動く (座標の読みが画面の動きと合う)
  await open('j-線形.xml');
  await page.evaluate(() => document.getElementById('text-mode-draw').click());
  await page.waitForTimeout(2000);
  let s = await st();
  check('LandXML の平面図でも回転のボタンが出る', s.shown, JSON.stringify(s));
  await page.locator('#view-md').click({ position: { x: 5, y: 5 }, force: true }).catch(() => {});
  await page.keyboard.press('r');
  await page.waitForTimeout(500);
  s = await st();
  check('LandXML の平面図を R で 90°', s.deg === '90°' && s.turned === 'view-md side', JSON.stringify(s));
  const box = () => page.evaluate(() => {
    const svg = document.querySelector('#view-md svg.ld-svg'), g = svg && svg.querySelector('g');
    if (!g) return null;
    const r = svg.getBoundingClientRect(), b = g.getBoundingClientRect();
    return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, left: b.left, top: b.top };
  });
  const b0 = await box();
  let drag = null;
  if (b0) {
    await page.mouse.move(b0.cx, b0.cy);
    await page.mouse.down();
    await page.mouse.move(b0.cx + 20, b0.cy, { steps: 2 });
    await page.mouse.move(b0.cx + 40, b0.cy, { steps: 2 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    const b1 = await box();
    drag = { dx: b1.left - b0.left, dy: b1.top - b0.top };
  }
  check('LandXML の平面図を回してドラッグすると、右へ動かした分だけ右へ動く', !!drag && Math.abs(drag.dx - 40) < 3 && Math.abs(drag.dy) < 3, JSON.stringify(drag));
  await shot('j-線形-drag');
  // 3D (点群) では出さない
  await open('l-点群.xyz', 4000);
  s = await st();
  check('3D の点群では回転のボタンを出さない', !s.shown && !s.turned, JSON.stringify(s));
  await shot('l-点群');
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて ok');
process.exit(errors.length ? 1 : 0);
