// 納品の比べ合わせの煙試験 (0.993): 小さな成果品を開き、「別の納品と比べる」で訂正後のフォルダを選ぶと、中身の違うファイル・
// こちらだけ・相手だけと、管理ファイルの項目の違いが一覧に出て、CSV に保存できること。
//   node tests/regress/delivery-compare-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], shots = process.argv[3];
const B = s => Buffer.from(s, 'utf8');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEklEQVR4nGP4z8CAB+GTG8HSALfKY52fTcuYAAAAAElFTkSuQmCC', 'base64');
const photoXml = t => B('<?xml version="1.0" encoding="UTF-8"?>\n<photodata><写真情報><シリアル番号>1</シリアル番号><写真ファイル名>P0000001.PNG</写真ファイル名><写真タイトル>' + t + '</写真タイトル></写真情報></photodata>');
const A = { 'INDEX_C.XML': B('<?xml version="1.0" encoding="UTF-8"?>\n<constdata><工事件名>比べる試験</工事件名></constdata>'), 'PHOTO/PHOTO.XML': photoXml('着工前'), 'PHOTO/PIC/P0000001.PNG': PNG, 'PHOTO/PIC/P0000009.PNG': PNG };
const Bside = { 'INDEX_C.XML': A['INDEX_C.XML'], 'PHOTO/PHOTO.XML': photoXml('着手前'), 'PHOTO/PIC/P0000001.PNG': PNG, 'OTHRS/OTHRS.XML': B('<othrsdata/>') };
const data = {};
for (const [n, b] of Object.entries(A)) data['A/' + n] = b.toString('base64');
for (const [n, b] of Object.entries(Bside)) data['B/' + n] = b.toString('base64');
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP', acceptDownloads: true });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.exposeFunction('__qdRead', n => data[n]);
  await page.addInitScript(names => {
    const dir = (name, prefix) => ({ kind: 'directory', name, async *values() {
      const here = new Set();
      for (const n of names) {
        if (!n.startsWith(prefix)) continue;
        const rest = n.slice(prefix.length), i = rest.indexOf('/');
        if (i < 0) yield { kind: 'file', name: rest, getFile: async () => { const b = atob(await window.__qdRead(n)), u = new Uint8Array(b.length); for (let k = 0; k < b.length; k++) u[k] = b.charCodeAt(k); return new File([u], rest, { lastModified: 0 }); } };
        else { const d = rest.slice(0, i); if (!here.has(d)) { here.add(d); yield dir(d, prefix + d + '/'); } }
      }
    } });
    let n = 0;
    window.showDirectoryPicker = async () => (n++ === 0 ? dir('訂正前', 'A/') : dir('訂正後', 'B/'));
  }, Object.keys(data));
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  await page.waitForTimeout(800);
  check('「…」に「別の納品と比べる」がある', await page.evaluate(() => !!document.querySelector('#more-pop button[data-for="tb-compare"]')));
  await page.evaluate(() => document.getElementById('tb-compare').click());
  await page.waitForSelector('#overlay-compare:not([hidden])', { timeout: 5000 });
  await page.waitForFunction(() => /^同じ /.test(document.getElementById('compare-summary').textContent), null, { timeout: 15000 });
  const sum = await page.evaluate(() => document.getElementById('compare-summary').textContent);
  check('件数', /同じ 2・中身が違う 1・こちらだけ 1・相手だけ 1/.test(sum), sum);
  const rows = await page.evaluate(() => [...document.querySelectorAll('#compare-tbody tr')].map(tr => [...tr.cells].map(c => c.textContent).join(' | ')));
  const all = rows.join('\n');
  check('中身が違う管理ファイルと項目の違い', /中身が違う \| 訂正前\/PHOTO\/PHOTO\.XML \| .*写真情報\/写真タイトル: 「着工前」 ← 相手 「着手前」/.test(all), all);
  check('こちらだけ', /こちらだけ \| 訂正前\/PHOTO\/PIC\/P0000009\.PNG/.test(all));
  check('相手だけ', /相手だけ \| OTHRS\/OTHRS\.XML \| 相手: 訂正後\/OTHRS\/OTHRS\.XML/.test(all));
  check('開く', await page.evaluate(() => document.querySelectorAll('#compare-tbody button').length >= 1));
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }), page.click('#compare-csv')]);
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  check('CSV', csv.startsWith('﻿"No.","違い","ファイル","相手のファイル","詳しく"') && /"中身が違う","訂正前\/PHOTO\/PHOTO\.XML"/.test(csv), csv.slice(0, 120));
  if (shots) await page.screenshot({ path: path.join(shots, 'delivery-compare.png') });
  await page.keyboard.press('Escape');
  check('Esc で閉じる', await page.evaluate(() => document.getElementById('overlay-compare').hidden));
  await ctx.close();
} catch (e) {
  check('例外', false, e && e.stack || String(e));
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて ok');
process.exit(errors.length ? 1 : 0);
