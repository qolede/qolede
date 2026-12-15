// 【追加 0.5061】誤り・安定のレビュー 9 巡目 1 回目 (93 回目) の煙試験。見本のファイルは要らない。
//   S1 管理ファイルに無いフォルダは名前で並ぶ (読み込んだ順に依らない)
//   S2 管理ファイルとして読めなかった XML が、読み取り結果の一覧に名前と理由で載る
//   node tests/regress/review-5061.mjs <Qolede0NNN.html か dist/index.html>
//   ブラウザーは Edge (QD_BROWSER で実行ファイルを替えられる)。日本語の名前を渡すので、Linux では LANG=C.UTF-8 などで動かす
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-5061-'));
const root = path.join(dir, '業務');
fs.mkdirSync(path.join(root, 'OTHRS', 'ORG001'), { recursive: true });
fs.writeFileSync(path.join(root, 'INDEX_D.XML'), '<?xml version="1.0" encoding="UTF-8"?>\n<gyomudata DTD_version="05"><基礎情報><その他フォルダ名>OTHRS</その他フォルダ名><その他フォルダ日本語名>その他</その他フォルダ日本語名></基礎情報><業務件名>誤りの試験</業務件名></gyomudata>');
fs.writeFileSync(path.join(root, 'OTHRS', 'ORG001', 'A.txt'), 'a');
for (const i of [1, 2, 3]) fs.writeFileSync(path.join(root, 'OTHRS', 'ORG001', `BAD${i}.xml`), `<?xml version="1.0"?><data><a>${i}</a>`);
// 管理ファイルに無いフォルダ (作る順は名前の順と違える)
for (const d of ['Z9', 'M10', 'A1', 'M2']) { fs.mkdirSync(path.join(root, d)); fs.writeFileSync(path.join(root, d, 'x.txt'), d); }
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
  await page.waitForTimeout(1500);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#folder-btn').click()]);
  await chooser.setFiles(root);
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 60000 });
  await page.waitForTimeout(1000);
  const labels = await page.evaluate(() => Array.from(document.querySelectorAll('#file-tree .tree-label')).map(e => (e.textContent || '').trim()));
  const top = labels.filter(t => /^(A1|M2|M10|Z9|その他)(\s|$)/.test(t)).map(t => t.split(/\s/)[0]);
  check('XML のフォルダの後に、XML に無いフォルダが名前の順', top.join(',') === 'その他,A1,M2,M10,Z9', top.join(','));
  await page.evaluate(() => document.getElementById('sb-readlog')?.click());
  await page.waitForSelector('#readlog-tbody tr', { timeout: 10000 });
  const log = await page.evaluate(() => document.getElementById('readlog-tbody')?.textContent || '');
  for (const i of [1, 2, 3]) check(`読み取り結果に BAD${i}.xml`, new RegExp(`BAD${i}\\.xml[\\s\\S]*?管理ファイル \\(XML\\) として読めなかった`).test(log));
} finally {
  await browser.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
if (errors.length) { console.log('NG ' + errors.length + ' 件'); process.exit(1); }
console.log('すべて ok');
