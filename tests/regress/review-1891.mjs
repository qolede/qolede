// 【追加 0.1891】34 回目のコード全体レビューの R2 を Chrome で確かめる (見本は中で作る)。
//   node tests/regress/review-1891.mjs <HTML>
// R2: 点群 (PLY) を開いたとき、ツールバーの拡大・縮小・全体・1:1 が押せて、押しても例外が出ない
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = path.resolve(process.argv[2]);
const browser = await chromium.launch({ executablePath: process.env.QD_BROWSER || undefined });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ja-JP' });
await ctx.route(/^https?:/, r => r.abort());
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push(String(e.message || e)));
await page.addInitScript(() => {
  const ply = () => {
    const rows = [];
    for (let i = 0; i < 2000; i++) rows.push((i % 50) * 0.1 + ' ' + Math.floor(i / 50) * 0.1 + ' ' + ((i * 7) % 13) * 0.05 + ' ' + (i % 256) + ' 128 64');
    const head = 'ply\nformat ascii 1.0\nelement vertex ' + rows.length + '\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n';
    return new TextEncoder().encode(head + rows.join('\n') + '\n');
  };
  const files = { 'TEN.PLY': ply };
  window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'R1891', async *values() {
    for (const [n, f] of Object.entries(files)) yield { kind: 'file', name: n, getFile: async () => new File([f()], n, { lastModified: 0 }) };
  } });
});
await page.goto(pathToFileURL(html).href, { waitUntil: 'load' });
let bad = 0;
const ok = (cond, what) => { console.log((cond ? '  ok ' : '  NG ') + what); if (!cond) bad++; };
await page.locator('#folder-btn').click();
await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
await page.waitForTimeout(1500);

console.log('R2 点群の拡大・縮小・全体のボタン');
await page.locator('#sidebar').getByText('TEN.PLY').first().click();
await page.waitForFunction(() => !!document.querySelector('#viewer canvas, .pt-host canvas, canvas'), null, { timeout: 30000 }).catch(() => {});
await page.waitForTimeout(3000);
const ids = ['tb-zoom-in', 'tb-zoom-out', 'tb-zoom-100', 'tb-fit-both'];
const dis = await page.evaluate(ids => ids.map(id => { const b = document.getElementById(id); return b ? b.disabled : null; }), ids);
ok(dis.every(d => d === false), 'ボタンが押せる ' + JSON.stringify(Object.fromEntries(ids.map((id, i) => [id, dis[i]]))));
for (const id of ['tb-zoom-in', 'tb-zoom-out', 'tb-fit-both']) {
  const b = page.locator('#' + id);
  if (await b.isVisible().catch(() => false)) await b.click().catch(e => errors.push('click ' + id + ': ' + e.message));
  else await page.evaluate(id => document.getElementById(id)?.click(), id);
  await page.waitForTimeout(400);
}
ok(errors.length === 0, 'ページの例外が無い (' + errors.join(' / ') + ')');
await browser.close();
console.log(bad ? 'NG ' + bad + ' 件' : 'すべて合格');
process.exit(bad ? 1 : 0);
