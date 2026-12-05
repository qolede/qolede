// 【追加 0.687】白黒の TIFF を、PDF に包んで見えている範囲だけ描く (PdfPane の TIFF の出どころ) の煙試験。版の HTML を Edge で開く。
//   node tests/regress/tiff-pane-smoke.mjs <版の HTML>
// 見本 (tests/fixtures/tiff-pdf/) を 1 つのフォルダとして開き、次を確かめる。
//   ・白黒 G4 は窓 (#view-pdf) で出て、<img> は隠れている。小さいカラーは今までどおり <img>、3000 万画素を超えるカラーは窓 (0.688)。
//   ・自前の上限 (1.2 億画素) を超える G4 (g4-huge.tif。2.8 億画素) も窓で出る。属性の画素数が合う。
//   ・複数ページ: PageDown で 2 ページ目へ送ると、描いた絵が変わり、帯の番号も変わる。
//   ・回転: 右へ回すと、ページの縦横が入れ替わって描かれる。
//   ・印刷: 印刷の準備 (PrintUi.prepareImage) で、ページの絵 (2400 万画素まで) ができる。
//   ・ページのエラー・「予期しないエラー」のトーストが出ない。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const html = process.argv[2];
if (!html) { console.error('使い方: node tests/regress/tiff-pane-smoke.mjs <版の HTML>'); process.exit(2); }
const dir = path.join(here, '..', 'fixtures', 'tiff-pdf');
const names = ['g4.tif', 'g4-pages3.tif', 'g4-huge.tif', 'rgb-lzw.tif', 'rgb-big-flat.tif'];
const data = names.map(n => fs.readFileSync(path.join(dir, n)));

const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
await ctx.route(/^https?:/, r => r.abort());
await page.exposeFunction('__qdRead', i => data[i].toString('base64'));
await page.addInitScript((list) => {
  window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'TIFF', async *values() {
    for (let i = 0; i < list.length; i++) {
      const name = list[i];
      yield { kind: 'file', name, getFile: async () => new File([Uint8Array.from(atob(await window.__qdRead(i)), c => c.charCodeAt(0))], name, { lastModified: 0 }) };
    }
  } });
}, names);
await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
await page.locator('#folder-btn').click();
await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 60000 });
await page.waitForTimeout(1000);

let ng = 0;
const row = (name, msg, ok) => { if (!ok) ng++; console.log((ok ? '  ok  ' : '  NG  ') + name.padEnd(30) + msg); };
// 窓が描き終わった (または <img> が出た) まで待つ。返すのは見え方
const state = () => page.evaluate(() => {
  const p = document.getElementById('view-pdf'), im = document.getElementById('view-image');
  const pane = !!p && getComputedStyle(p).display !== 'none';
  const c = pane ? p.querySelector('canvas') : null;
  let sum = 0;
  if (c && c.width) { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 0; i < d.length; i += 4 * 97) sum += d[i]; }
  const toast = [...document.querySelectorAll('[class*=toast]')].map(e => e.textContent || '').filter(t => /予期しない|処理に失敗/.test(t));
  return { pane, busy: pane && p.classList.contains('pdf-notice'), note: pane ? (document.getElementById('pdf-note') || {}).textContent : '',
    img: !!im && im.style.display === 'block' && im.naturalWidth > 0, imgSrc: im && im.getAttribute('src'), sum, toast,
    pageNo: (document.querySelector('#page-bar input') || {}).value || '', status: (document.getElementById('status-bar') || document.body).innerText };
});
const settle = async () => {
  await page.waitForTimeout(250);
  for (let i = 0; i < 120; i++) {
    const s = await state();
    if ((s.pane && !s.busy) || s.img) return s;
    await page.waitForTimeout(250);
  }
  return state();
};
// 【変更 0.766】下の状態表示の画素数は、絵が出た少し後に入る。1 回だけ読むと、まれに空のまま読んで NG になっていた
// (0.688・0.766 の煙試験)。期待する文字が出るまで 10 秒まで待つ
const statusWith = async (re) => {
  for (let i = 0; i < 40; i++) {
    const t = await page.evaluate(() => (document.getElementById('status-bar') || document.body).innerText);
    if (re.test(t)) return t;
    await page.waitForTimeout(250);
  }
  return page.evaluate(() => (document.getElementById('status-bar') || document.body).innerText);
};
const open = async (n) => { await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), n); return settle(); };

let s = await open('g4.tif');
row('G4 は窓で出る', s.pane ? '窓' : (s.img ? '<img>' : '出ない ' + s.note), s.pane && !s.busy && !s.imgSrc);

s = await open('g4-huge.tif');
row('上限を超える G4 も窓で出る', s.pane ? '窓' : (s.img ? '<img>' : '出ない ' + s.note), s.pane && !s.busy);
let st = await statusWith(/20000\s*×\s*14000/);
row('上限を超える G4 の画素数', (/画素数[^\n]*/.exec(st) || [''])[0], /20000\s*×\s*14000/.test(st));

s = await open('g4-pages3.tif');
const before = s.sum;
row('複数ページの 1 ページ目', '帯 ' + s.pageNo, s.pane && !s.busy);
await page.locator('#view-pdf').click({ position: { x: 20, y: 20 } }).catch(() => {});
await page.keyboard.press('PageDown');
s = await settle();
row('PageDown で 2 ページ目', '帯 ' + s.pageNo + '・絵が' + (s.sum !== before ? '変わった' : '同じ'), s.pane && !s.busy && s.pageNo === '2' && s.sum !== before);

const size = () => page.evaluate(() => { const c = document.querySelector('#view-pdf canvas'); return c ? c.width + 'x' + c.height : ''; });
const sum0 = s.sum;
await page.locator('#dock-rotr').click().catch(async () => { await page.keyboard.press('r'); });
s = await settle();
row('右へ回す', '描き直し ' + (s.sum !== sum0 ? 'あり' : 'なし') + '・' + await size(), s.pane && !s.busy && s.sum !== sum0);

const pr = await page.evaluate(async () => {
  const P = window.EDelivViewer.print;
  const cur = P.current();
  try {
    const img = await P.prepareImage(cur);
    return { kind: cur.kind, w: img.naturalWidth, h: img.naturalHeight };
  } catch (e) { return { kind: cur.kind, err: String(e && e.message || e) }; }
  finally { try { P.cleanup(); } catch (e) {} }
});
row('印刷の絵 (回した向き)', pr.err ? pr.err : pr.kind + ' ' + pr.w + '×' + pr.h, pr.kind === 'image' && pr.w === 400 && pr.h === 600);

s = await open('rgb-lzw.tif');
row('小さいカラーは <img> のまま', s.img ? '<img>' : (s.pane ? '窓' : '出ない'), s.img && !s.pane);

s = await open('rgb-big-flat.tif');   // 【追加 0.688】3000 万画素を超えるカラーは窓
row('大きいカラーは窓で出る', s.pane ? '窓' : (s.img ? '<img>' : '出ない'), s.pane && !s.busy);
st = await statusWith(/7000\s*×\s*4500/);
row('大きいカラーの画素数', (/画素数[^\n]*/.exec(st) || [''])[0], /7000\s*×\s*4500/.test(st));

// 一覧の縮小画像: 上限を超える G4 も、壊れた印ではなく絵が出る (PDFium で縮めて描く)
await page.locator('#crumb-list').click();
let thumb = null;
for (let i = 0; i < 60 && !(thumb && thumb.w); i++) {
  await page.waitForTimeout(500);
  thumb = await page.evaluate(() => {
    const tile = [...document.querySelectorAll('.gallery-item')].find(e => ((e.querySelector('.gallery-name') || {}).textContent || '').trim() === 'g4-huge.tif');
    const im = tile ? tile.querySelector('img') : null;
    return { w: im && im.complete ? im.naturalWidth : 0, broken: !!(tile && tile.querySelector('.gallery-icon')) };
  });
}
row('上限を超える G4 の縮小画像', thumb && thumb.w ? thumb.w + ' px の絵' : (thumb && thumb.broken ? '壊れた印' : '出ない'), !!(thumb && thumb.w));
if (s.toast.length) row('トースト', s.toast.join(' / '), false);

await browser.close();
if (errors.length) { console.log('ページのエラー:\n' + errors.join('\n')); ng++; }
console.log(ng ? ng + ' 件 NG' : 'エラーなし');
process.exit(ng ? 1 : 0);
