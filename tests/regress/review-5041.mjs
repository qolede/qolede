// 【追加 0.5041】速さのレビュー 9 巡目 2 回目 (92 回目) の煙試験: 小さな文字のファイルが多い成果品で「本文で探す」が当たりを 1 つだけ見つけ、
// 先読み (R1) で手早く終わることを確かめる。見本のファイルは要らない。日本語の名前のファイルを渡すので LANG=C.UTF-8 などで走らせる。
//   node tests/regress/review-5041.mjs <Qolede0NNN.html か dist/index.html>
//   ブラウザーは Edge (QD_BROWSER で実行ファイルを替えられる)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-5041-'));
const root = path.join(dir, '業務');
fs.mkdirSync(path.join(root, 'OTHRS', 'ORG001'), { recursive: true });
fs.writeFileSync(path.join(root, 'INDEX_D.XML'), '<?xml version="1.0" encoding="UTF-8"?>\n<gyomudata DTD_version="05"><基礎情報><適用要領基準>土木202602-01</適用要領基準></基礎情報><業務件名>本文で探す試験</業務件名></gyomudata>');
for (let i = 1; i <= 3000; i++) fs.writeFileSync(path.join(root, 'OTHRS', 'ORG001', `M${i}.txt`), `打合せ記録 ${i}\n` + (i === 2345 ? '仮設の足場の点検は済み\n' : '特記なし\n').repeat(3));
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.addInitScript(() => { delete window.showDirectoryPicker; });
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.EDelivViewer, null, { timeout: 60000 });
  await page.waitForTimeout(2000);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#folder-btn').click()]);
  await chooser.setFiles(root);
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 120000 });
  await page.waitForTimeout(1500);
  await page.evaluate(() => document.getElementById('tb-fts').click());   // 幅が狭いとツールバーでは畳まれている
  await page.waitForFunction(() => !document.getElementById('overlay-fts').hidden);
  await page.fill('#fts-q', '足場の点検');
  const t0 = Date.now();
  await page.click('#fts-go');
  const done = () => page.waitForFunction(() => { const s = document.getElementById('fts-summary')?.textContent || ''; return /見つかった所/.test(s) && !/探しています/.test(s); }, null, { timeout: 120000, polling: 50 });
  await done();
  const ms = Date.now() - t0;
  const s = await page.evaluate(() => document.getElementById('fts-summary').textContent);
  check('当たりは 1 ファイル 3 か所', /見つかった所 3 \(1 ファイル\)/.test(s), s);
  check('当たったのは M2345.txt', await page.evaluate(() => /M2345\.txt/.test(document.getElementById('fts-list').textContent)));
  check('3,000 件を 6 秒以内', ms < 6000, ms + ' ms');
  // 2 回目は覚えた本文から
  const t1 = Date.now();
  await page.click('#fts-go');
  await done();
  check('2 回目は 1 秒以内', Date.now() - t1 < 1000, (Date.now() - t1) + ' ms');
} finally {
  await browser.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
if (errors.length) { console.log('NG ' + errors.length + ' 件'); process.exit(1); }
console.log('すべて ok');
