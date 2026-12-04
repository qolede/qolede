// 大きな表の行の仮想化の煙試験 (0.962): 10 万行 × 12 列の CSV を開き、末尾へ一気に動かしても固まらず (作る行は一定)、末尾の行が見えること、
// 先頭へ戻せること、倍率を変えても見ている所の行があること。
//   node tests/regress/table-virtual-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
//   WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], shots = process.argv[3];
const ROWS = 100000, COLS = 12;
const lines = ['No,' + Array.from({ length: COLS - 1 }, (_, i) => '項目' + (i + 1)).join(',')];
for (let r = 1; r < ROWS; r++) lines.push(r + ',' + Array.from({ length: COLS - 1 }, (_, i) => (r * 10 + i) / 10).join(','));
const csv = Buffer.from(lines.join('\r\n') + '\r\n', 'utf8');
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
const state = page => page.evaluate(() => {
  const el = document.getElementById('view-office'), rows = [...el.querySelectorAll('.ocs-grid tbody tr:not(.ocs-spacer)')];
  const sr = el.getBoundingClientRect();
  const seen = rows.filter(tr => { const r = tr.getBoundingClientRect(); return r.bottom > sr.top + 30 && r.top < sr.bottom; }).map(tr => Number(tr.firstElementChild.textContent));
  return { made: rows.length, first: seen[0], last: seen[seen.length - 1], seen: seen.length };
});
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.exposeFunction('__qdRead', () => csv.toString('base64'));
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: '工事', async *values() {
      yield { kind: 'file', name: '大きな表.csv', getFile: async () => {
        const b = atob(await window.__qdRead()), u = new Uint8Array(b.length);
        for (let k = 0; k < b.length; k++) u[k] = b.charCodeAt(k);
        return new File([u], '大きな表.csv', { lastModified: 0 });
      } };
    } });
  });
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  await page.evaluate(() => window.EDelivViewer.jumpToFileName('大きな表.csv'));
  await page.waitForSelector('#view-office .ocs-grid tbody tr', { timeout: 60000 });
  await page.waitForTimeout(500);
  let s = await state(page);
  check('先頭が見える', s.first === 1, JSON.stringify(s));
  const made0 = s.made;
  // 末尾へ一気に
  const t0 = Date.now();
  await page.evaluate(() => { const el = document.getElementById('view-office'); el.scrollTop = el.scrollHeight; });
  await page.waitForFunction(() => [...document.querySelectorAll('#view-office .ocs-grid tbody tr:not(.ocs-spacer)')].some(tr => tr.firstElementChild.textContent === '100000'), null, { timeout: 20000 }).catch(() => {});
  const ms = Date.now() - t0;
  s = await state(page);
  check('末尾へ一気に動かすと末尾の行が見える', s.last === 100000, JSON.stringify(s));
  check('末尾まで 2 秒以内', ms < 2000, ms + ' ms');
  check('作る行は一定 (全部は作らない)', s.made < 5000 && s.made <= made0 * 3 + 10, s.made + ' 行 (最初 ' + made0 + ' 行)');
  if (shots) await page.screenshot({ path: path.join(shots, 'table-end.png') });
  // 中ほど
  await page.evaluate(() => { const el = document.getElementById('view-office'); el.scrollTop = el.scrollHeight * 0.5; });
  await page.waitForTimeout(400);
  s = await state(page);
  check('中ほどに見える行がある', s.seen > 10 && s.first > 40000 && s.first < 60000, JSON.stringify(s));
  // 倍率を変える (縮小)
  await page.keyboard.press('Control+Minus').catch(() => {});
  await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find(x => /縮小/.test(x.textContent || '')); if (b) b.click(); });
  await page.waitForTimeout(600);
  s = await state(page);
  check('縮小しても見ている所の行がある', s.seen > 10, JSON.stringify(s));
  if (shots) await page.screenshot({ path: path.join(shots, 'table-mid-zoom.png') });
  // 先頭へ戻す
  await page.evaluate(() => { document.getElementById('view-office').scrollTop = 0; });
  await page.waitForTimeout(400);
  s = await state(page);
  check('先頭へ戻せる', s.first === 1, JSON.stringify(s));
} catch (e) {
  check('例外', false, e && e.stack || String(e));
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて ok');
process.exit(errors.length ? 1 : 0);
