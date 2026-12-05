// IFC の階層と土質試験の表の煙試験 (0.543): 見本 3 つを開いて、ボタンの出方・木の開閉・属性・検索・表・文字に戻れることを確かめる。
//   node tests/regress/ifc-soil-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ] [実物の土質試験結果一覧表 XML]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
// 【変更 0.1012】0.982 から表示の形のボタン (#text-mode-*) は操作盤の「整形 ▾」の中に入り、見えないまま押せなかった。押すのは要素の click() で行う
import { chromium } from 'playwright-core';
import { IFC_TEXT, SHEET_A1216, SOIL_LIST } from '../fixtures/ifc-soil-make.mjs';

const html = process.argv[2], shots = process.argv[3], realList = process.argv[4];
const files = [['sample.ifc', Buffer.from(IFC_TEXT)], ['STB0001.XML', Buffer.from(SOIL_LIST)], ['A1216001.XML', Buffer.from(SHEET_A1216)], ['plain.xml', Buffer.from('<?xml version="1.0"?><a><b>1</b></a>')]];
if (realList) files.push(['STREAL.XML', fs.readFileSync(realList)]);
const data = files.map(f => f[1].toString('base64')), names = files.map(f => f[0]);
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP' });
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
  const open = async n => { await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), n); await page.waitForTimeout(1200); };
  const btn = () => page.evaluate(() => { const b = document.getElementById('text-mode-draw'); return { hidden: b.hidden, label: b.textContent, pressed: b.getAttribute('aria-pressed') }; });

  // ---- IFC ----
  await open('sample.ifc');
  const b1 = await btn();
  check('IFC は「3D・階層」が既定', !b1.hidden && b1.label === '3D・階層' && b1.pressed === 'true', JSON.stringify(b1));
  await page.waitForSelector('#view-md .ifc-tree .ifc-n', { timeout: 10000 });
  const names1 = await page.evaluate(() => [...document.querySelectorAll('#view-md .ifc-tree .ifc-name')].map(x => x.textContent));
  check('階層が階まで開く', ['Site A', 'Building', '1F'].every(n => names1.includes(n)), JSON.stringify(names1));
  check('階層に入っていない物の見出し', names1.includes('階層に入っていない物'));
  const over = await page.locator('#view-md .ifc-side').innerText();
  check('概要にスキーマと件数', /IFC4/.test(over) && /IfcWall/.test(over) && /長さ mm/.test(over));
  if (shots) await page.screenshot({ path: path.join(shots, 'ifc-1.png') });
  await page.locator('#view-md .ifc-tree .ifc-n[data-id="12"] > .ifc-h .ifc-tg').click();
  await page.locator('#view-md .ifc-tree .ifc-n[data-id="20"] > .ifc-h .ifc-name').click();
  await page.waitForTimeout(200);
  const side = await page.locator('#view-md .ifc-side').innerText();
  check('部材の属性', ['TAG-1', 'Pset_WallCommon', 'BaseQuantities', '3000 mm', 'Concrete', 'Type W1', 'A-1'].every(s => side.includes(s)), side.slice(0, 120));
  if (shots) await page.screenshot({ path: path.join(shots, 'ifc-2.png') });
  await page.locator('#view-md .ifc-tree').focus();
  const before = await page.evaluate(() => window.EDelivViewer.state.currentIndex);
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(150);
  const sel2 = await page.evaluate(() => document.querySelector('#view-md .ifc-sel')?.dataset.id);
  check('下のキーで次の行', sel2 && sel2 !== '20', String(sel2));
  check('キーでファイルが移らない', before === await page.evaluate(() => window.EDelivViewer.state.currentIndex));
  await page.locator('#view-md .ifc-find').fill('Opening');
  await page.locator('#view-md .ifc-find').press('Enter');
  await page.waitForTimeout(200);
  check('検索で開口へ', await page.evaluate(() => document.querySelector('#view-md .ifc-sel')?.dataset.id) === '22');
  await page.locator('#view-md .ifc-find').fill('存在しない');
  await page.locator('#view-md .ifc-find').press('Enter');
  check('見つからないと出る', /見つかりません/.test(await page.locator('#view-md .ifc-count').innerText()));
  await page.evaluate(id => document.getElementById(id).click(), 'text-mode-text');
  await page.waitForTimeout(400);
  check('「文字」で中身', await page.evaluate(() => !document.querySelector('#view-md .ifc-wrap') && /IFCPROJECT/.test(document.getElementById('view-text').textContent)));
  await page.evaluate(id => document.getElementById(id).click(), 'text-mode-draw');
  await page.waitForSelector('#view-md .ifc-tree .ifc-n', { timeout: 10000 });
  check('「3D・階層」に戻れる', true);

  // ---- 一覧表 ----
  await open('STB0001.XML');
  const b2 = await btn();
  check('一覧表に「表」のボタン', !b2.hidden && b2.label === '表', JSON.stringify(b2));
  await page.evaluate(id => document.getElementById(id).click(), 'text-mode-draw');
  await page.waitForSelector('#view-md .sl-wrap table', { timeout: 5000 });
  const t = await page.evaluate(() => ({ rows: document.querySelectorAll('#view-md .sl-t tbody tr').length, head: document.querySelector('#view-md .sl-head').textContent, ths: [...document.querySelectorAll('#view-md .sl-t thead th')].map(x => x.textContent) }));
  check('一覧表が 2 行', t.rows === 2, JSON.stringify(t.ths.slice(0, 6)));
  check('見出しの調査名', /○○地区土質調査/.test(t.head));
  check('単位', t.ths.some(s => /湿潤密度.*Mg\/m³/.test(s)));
  if (shots) await page.screenshot({ path: path.join(shots, 'soil-list.png') });

  // ---- データシート ----
  await open('A1216001.XML');
  check('データシートに「表」のボタン', (await btn()).label === '表');
  await page.waitForSelector('#view-md .sl-wrap table', { timeout: 5000 });   // 前の選択 (表) が残る
  const s = await page.locator('#view-md .sl-wrap').innerText();
  check('データシートの中身', ['土の一軸圧縮試験', '供試体 1', '軸圧縮過程', '35.0, 35.1', '110'].every(k => s.includes(k)));
  check('グラフは数えるだけと知らせる', /グラフ 1 件/.test(await page.evaluate(() => document.getElementById('text-note').textContent)));
  if (shots) await page.screenshot({ path: path.join(shots, 'soil-sheet.png') });
  await page.evaluate(id => document.getElementById(id).click(), 'text-mode-table');
  await page.waitForTimeout(400);
  check('「整形」で木に戻れる', await page.evaluate(() => !!document.querySelector('#view-md .dt-wrap')));

  // ---- ふつうの XML ----
  await open('plain.xml');
  check('ふつうの XML に「表」は出ない', (await btn()).hidden);

  if (realList) {
    await open('STREAL.XML');
    await page.evaluate(id => document.getElementById(id).click(), 'text-mode-draw');
    await page.waitForSelector('#view-md .sl-wrap table', { timeout: 5000 });
    const n = await page.evaluate(() => ({ rows: document.querySelectorAll('#view-md .sl-t tbody tr').length, cols: document.querySelectorAll('#view-md .sl-t thead tr:last-child th').length, head: document.querySelector('#view-md .sl-head').textContent.slice(0, 120) }));
    console.log('   実物の様式', JSON.stringify(n));
    check('Shift_JIS の様式の例を読める', n.rows > 0 && /調査/.test(n.head));
    if (shots) await page.screenshot({ path: path.join(shots, 'soil-real.png'), fullPage: false });
  }
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて通りました');
process.exit(errors.length ? 1 : 0);
