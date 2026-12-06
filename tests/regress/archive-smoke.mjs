// フォルダの中の LZH・tar.gz・gz・ifcZIP の煙試験 (0.959): 選ぶと目次が出ること、「中のファイルをツリーに広げる」で中のファイルが
// ツリーに並んで開けること、-lh3- のような取り出せない中身が目次に出ること。【変更 0.1110】-lh1- は取り出せるようになったので、開けることを見る
// 【追加 0.1193】7z (LZMA2・ソリッド。7-Zip 23.01 で作った小さな書庫を中に持つ)
//   node tests/regress/archive-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
//   見本はその場で作る (tests/fixtures/lzh-make.mjs・zip-make.mjs)。WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { buildLzh, buildTar } from '../fixtures/lzh-make.mjs';
import { buildZip } from '../fixtures/zip-make.mjs';

const html = process.argv[2], shots = process.argv[3];
const B = s => Buffer.from(s, 'utf8');
const A = s => Array.from(s, c => c.charCodeAt(0));
let long = ''; for (let i = 0; long.length < 30000; i++) long += '測点 No.' + (i % 23) + ' 地盤高 ' + (10 + i % 7) + '\n';
const files = {
  '古い.lzh': Buffer.from(buildLzh([
    { name: A('readme.txt'), data: B('LZH の中の説明'), method: 'lh5', level: 1 },
    { name: A('long.txt'), dir: [0x8e, 0xca, 0x90, 0x5e], data: B(long), method: 'lh7', level: 2 },
    { name: A('old.txt'), data: B('x'), method: 'lh3', level: 0 },
    { name: A('lharc.txt'), data: B('LHarc の書庫の中身 '.repeat(20)), method: 'lh1', level: 0 }   // 【追加 0.1110】
  ])),
  '束.tgz': zlib.gzipSync(buildTar([{ name: 'DOC/', type: '5' }, { name: 'DOC/メモ.txt', data: B('tar.gz の中のメモ') }])),
  '測点.csv.gz': zlib.gzipSync(B('X,Y\n1,2\n')),
  '成果.7z': Buffer.from('N3q8ryccAAS8o1LCvwAAAAAAAAAiAAAAAAAAAPaWFszgBYAANV0ANBlJ7o3pBhLsgZ0eVoLqlnxRsXLOly9T60kNCHgCG8P9ZY+lrsDq1oHswaHgczWCEV1e+QAAAACBMweuD9HFlIygkKB3XsVAGJ/h+Lz+FWdO7vH+MwnU+pOcbOcrA9Yteb75mSOUK3YUFppSagVFA9SHT6fwXNxV2a+jxfbUTBP/f2R16ki+uV+be4HobeGS/GY8VNU46EDPlybyEbQChDEgEWDkoYzs4j4P43+JrVWwFVNoHAAAABcGPQEJgIIABwsBAAEjAwEBBV0AEAAADIC2CgGhw78nAAA=', 'base64'),   // 【追加 0.1193】a.txt・empty.dat・写真/測点.txt
  'model.ifczip': buildZip([{ name: 'model.ifc', data: B('ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n') }])
};
const data = Object.fromEntries(Object.entries(files).map(([n, b]) => [n, Buffer.from(b).toString('base64')]));
const names = Object.keys(files);
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
const ids = page => page.evaluate(() => window.EDelivViewer.state.files.map(f => f.id));
const toc = page => page.evaluate(() => ({ main: document.getElementById('unsupported-main').textContent, rows: [...document.querySelectorAll('.qd-zip-in-list li')].map(li => li.textContent) }));
async function expand(page, name, idRe) {
  await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), name);
  await page.waitForSelector('#view-unsupported .qd-zip-in', { timeout: 10000 });
  const t = await toc(page);
  await page.click('.qd-zip-in-bar button');
  await page.waitForFunction(re => window.EDelivViewer.state.files.some(f => new RegExp(re).test(f.id)), idRe, { timeout: 15000 }).catch(() => {});
  return t;
}
async function textOf(page, name, re) {
  await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), name);
  await page.waitForFunction(r => new RegExp(r).test(document.getElementById('view-text').textContent), re, { timeout: 10000 }).catch(() => {});
  return page.evaluate(r => new RegExp(r).test(document.getElementById('view-text').textContent), re);
}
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
  // LZH
  const t = await expand(page, '古い.lzh', '古い\\.lzh/写真/long\\.txt$');
  check('LZH の目次', /^LZH「古い\.lzh」: ファイル 4 件/.test(t.main), t.main);
  check('取り出せない方式が目次に出る', t.rows.some(r => /old\.txt.*取り出せません: 未対応の方式 -lh3-/.test(r)), JSON.stringify(t.rows));
  if (shots) await page.screenshot({ path: path.join(shots, 'archive-lzh.png') });
  const all = await ids(page);
  check('LZH の中のファイルがツリーに並ぶ', ['root/古い.lzh/readme.txt', 'root/古い.lzh/写真/long.txt'].every(i => all.includes(i)), JSON.stringify(all.filter(i => i.includes('.lzh/'))));
  check('LZH (-lh5-) の中の文字を開ける', await textOf(page, 'readme.txt', 'LZH の中の説明'));
  check('LZH (-lh7-) の中の文字を開ける', await textOf(page, 'long.txt', '測点 No\\.22 地盤高'));
  check('LZH (-lh1-) の中の文字を開ける', await textOf(page, 'lharc.txt', 'LHarc の書庫の中身'));   // 【追加 0.1110】
  // tar.gz
  await expand(page, '束.tgz', '束\\.tgz/DOC/メモ\\.txt$');
  check('tar.gz の中の文字を開ける', await textOf(page, 'メモ.txt', 'tar\\.gz の中のメモ'));
  // gz
  const g = await expand(page, '測点.csv.gz', '測点\\.csv\\.gz/測点\\.csv$');
  check('gz の目次', /^gz「測点\.csv\.gz」: ファイル 1 件/.test(g.main), g.main);
  check('gz の中身がツリーに並ぶ', (await ids(page)).includes('root/測点.csv.gz/測点.csv'));
  // ifcZIP
  const z = await expand(page, 'model.ifczip', 'model\\.ifczip/model\\.ifc$');
  check('ifcZIP の目次', /^ZIP「model\.ifczip」: ファイル 1 件/.test(z.main), z.main);
  check('ifcZIP の中の IFC がツリーに並ぶ', (await ids(page)).includes('root/model.ifczip/model.ifc'));
  // 【追加 0.1193】7z
  const s7 = await expand(page, '成果.7z', '成果\\.7z/写真/測点\\.txt$');
  check('7z の目次', /^7z「成果\.7z」: ファイル 3 件/.test(s7.main), s7.main);
  if (shots) await page.screenshot({ path: path.join(shots, 'archive-7z.png') });
  const all7 = await ids(page);
  check('7z の中のファイルがツリーに並ぶ', ['root/成果.7z/a.txt', 'root/成果.7z/写真/測点.txt'].every(i => all7.includes(i)), JSON.stringify(all7.filter(i => i.includes('.7z/'))));
  check('7z の中の文字を開ける', await textOf(page, '測点.txt', '測点 No\\.1 地盤高 12\\.30'));
  if (shots) await page.screenshot({ path: path.join(shots, 'archive-tree.png') });
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて ok');
process.exit(errors.length ? 1 : 0);
