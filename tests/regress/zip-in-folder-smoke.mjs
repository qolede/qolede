// フォルダの中の ZIP の煙試験 (0.954): フォルダの ZIP を選ぶと目次が出ること、「中のファイルをツリーに広げる」で中のファイルが
// ツリーに並んで開けること (写真・文字)、ZIP の中の ZIP も同じように広げられること、管理ファイルのある ZIP に「電子成果品として開き直す」が出ること。
//   node tests/regress/zip-in-folder-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
//   見本はその場で作る (tests/fixtures/zip-make.mjs)。WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { buildZip } from '../fixtures/zip-make.mjs';

const html = process.argv[2], shots = process.argv[3];
const B = s => Buffer.from(s, 'utf8');
// 4×4 の赤い PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEklEQVR4nGP4z8CAB+GTG8HSALfKY52fTcuYAAAAAElFTkSuQmCC', 'base64');
const inner = buildZip([{ name: '中/メモ2.txt', data: B('中の中のメモ') }]);
const files = {
  'memo.txt': B('フォルダのメモ'),
  '添付.zip': buildZip([
    { name: 'PHOTO/', data: Buffer.alloc(0), method: 0 },
    { name: 'PHOTO/写真1.png', data: PNG, method: 0 },
    { name: '説明.txt', data: B('ZIP の中の説明') },
    { name: '内側.zip', data: inner, method: 0 }
  ]),
  '成果品.zip': buildZip([{ name: 'PRODUCT/INDEX_C.XML', data: B('<constdata/>') }, { name: 'chkres.pdf', data: B('%PDF-1.4') }])
};
const data = Object.fromEntries(Object.entries(files).map(([n, b]) => [n, b.toString('base64')]));
const names = Object.keys(files);
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
const treeIds = page => page.evaluate(() => window.EDelivViewer.state.files.map(f => f.id));
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.exposeFunction('__qdRead', n => data[n]);
  await page.addInitScript(ns => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: '工事', async *values() {
      for (const n of ns) yield { kind: 'file', name: n, getFile: async () => {
        const b = atob(await window.__qdRead(n)), u = new Uint8Array(b.length);
        for (let k = 0; k < b.length; k++) u[k] = b.charCodeAt(k);
        return new File([u], n, { lastModified: 0 });
      } };
    } });
  }, names);
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  // 目次
  await page.evaluate(() => window.EDelivViewer.jumpToFileName('添付.zip'));
  await page.waitForSelector('#view-unsupported .qd-zip-in', { timeout: 10000 });
  const toc = await page.evaluate(() => ({ main: document.getElementById('unsupported-main').textContent, rows: [...document.querySelectorAll('.qd-zip-in-list li')].map(li => li.firstChild.textContent), btns: [...document.querySelectorAll('.qd-zip-in-bar button')].map(b => b.textContent) }));
  check('目次の件数', /ファイル 3 件/.test(toc.main), toc.main);
  check('目次の名前', JSON.stringify(toc.rows) === JSON.stringify(['PHOTO/写真1.png', '説明.txt', '内側.zip']), JSON.stringify(toc.rows));
  check('管理ファイルの無い ZIP は「開き直す」を出さない', toc.btns.length === 1, JSON.stringify(toc.btns));
  if (shots) await page.screenshot({ path: path.join(shots, 'zip-in-folder-1.png') });
  // 広げる
  page.on('console', m => { if (process.env.QD_DEBUG) console.log('console:', m.type(), m.text()); });
  await page.click('.qd-zip-in-bar button');
  await page.waitForFunction(() => window.EDelivViewer.state.files.some(f => /添付\.zip\/説明\.txt$/.test(f.id)), null, { timeout: 15000 }).catch(async () => {
    console.log('debug:', await page.evaluate(() => JSON.stringify({ main: document.getElementById('unsupported-main').textContent, ids: window.EDelivViewer.state.files.map(f => f.id + ':' + f.type) })));
  });
  const ids = await treeIds(page);
  check('中のファイルがツリーに並ぶ', ['root/添付.zip/PHOTO', 'root/添付.zip/PHOTO/写真1.png', 'root/添付.zip/説明.txt', 'root/添付.zip/内側.zip'].every(i => ids.includes(i)), JSON.stringify(ids.filter(i => i.includes('.zip/'))));
  const row = await page.evaluate(() => [...document.querySelectorAll('#tree-root, .tree-row, [role=treeitem]')].map(e => e.textContent).find(t => /添付\.zip/.test(t)) || '');
  check('ZIP の行はフォルダになり件数が付く', /添付\.zip\s+\(3\)/.test(row), row.slice(0, 80));
  await page.waitForSelector('#view-folder', { state: 'visible', timeout: 10000 }).catch(() => {});
  if (shots) await page.screenshot({ path: path.join(shots, 'zip-in-folder-2.png') });
  // 中の写真を開く
  await page.evaluate(() => window.EDelivViewer.jumpToFileName('写真1.png'));
  await page.waitForFunction(() => { const i = document.getElementById('view-image'); return i && i.style.display !== 'none' && i.naturalWidth === 4; }, null, { timeout: 10000 }).catch(() => {});
  check('中の写真を開ける', await page.evaluate(() => document.getElementById('view-image').naturalWidth === 4));
  if (shots) await page.screenshot({ path: path.join(shots, 'zip-in-folder-3.png') });
  // 中の文字を開く
  await page.evaluate(() => window.EDelivViewer.jumpToFileName('説明.txt'));
  await page.waitForFunction(() => /ZIP の中の説明/.test(document.getElementById('view-text').textContent), null, { timeout: 10000 }).catch(() => {});
  check('中の文字を開ける', await page.evaluate(() => /ZIP の中の説明/.test(document.getElementById('view-text').textContent)));
  // ZIP の中の ZIP
  await page.evaluate(() => window.EDelivViewer.jumpToFileName('内側.zip'));
  await page.waitForSelector('#view-unsupported .qd-zip-in', { timeout: 10000 });
  await page.click('.qd-zip-in-bar button');
  await page.waitForFunction(() => window.EDelivViewer.state.files.some(f => /内側\.zip\/中\/メモ2\.txt$/.test(f.id)), null, { timeout: 15000 }).catch(() => {});
  await page.evaluate(() => window.EDelivViewer.jumpToFileName('メモ2.txt'));
  await page.waitForFunction(() => /中の中のメモ/.test(document.getElementById('view-text').textContent), null, { timeout: 10000 }).catch(() => {});
  check('ZIP の中の ZIP も広げて開ける', await page.evaluate(() => /中の中のメモ/.test(document.getElementById('view-text').textContent)));
  if (shots) await page.screenshot({ path: path.join(shots, 'zip-in-folder-4.png') });
  // 管理ファイルのある ZIP
  await page.evaluate(() => window.EDelivViewer.jumpToFileName('成果品.zip'));
  await page.waitForSelector('#view-unsupported .qd-zip-in', { timeout: 10000 });
  const btns = await page.evaluate(() => [...document.querySelectorAll('.qd-zip-in-bar button')].map(b => b.textContent));
  check('管理ファイルのある ZIP には「電子成果品として開き直す」', btns.includes('電子成果品として開き直す'), JSON.stringify(btns));
  // 前からあるファイルは今までどおり開ける
  await page.evaluate(() => window.EDelivViewer.jumpToFileName('memo.txt'));
  await page.waitForFunction(() => /フォルダのメモ/.test(document.getElementById('view-text').textContent), null, { timeout: 10000 }).catch(() => {});
  check('前からあるファイルも開ける', await page.evaluate(() => /フォルダのメモ/.test(document.getElementById('view-text').textContent)));
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて ok');
process.exit(errors.length ? 1 : 0);
