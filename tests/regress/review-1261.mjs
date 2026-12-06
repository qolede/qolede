// 【追加 0.1261】15 回目のコード全体レビューの R1・R2 を Chrome で確かめる (見本は中で作る)。
//   node tests/regress/review-1261.mjs <HTML>
// R1: 全面の窓 (本文で探す) を開いたまま出た知らせが、窓の中に出て見える
// R2: 選択欄 (appearance: base-select) の一覧を開いたまま押した → ・Space が裏のファイルを送らず、Esc は一覧だけを閉じる
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = path.resolve(process.argv[2]);
const browser = await chromium.launch({ executablePath: process.env.QD_BROWSER || undefined });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ja-JP' });
await ctx.route(/^https?:/, r => r.abort());
const page = await ctx.newPage();
await page.addInitScript(() => {
  const files = [['A.TXT', 'line1\nline2\n'], ['B.TXT', 'b\n'], ['C.TXT', 'c\n']];
  window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'R1261', async *values() {
    for (const [n, t] of files) yield { kind: 'file', name: n, getFile: async () => new File([t], n, { lastModified: 0 }) };
  } });
});
await page.goto(pathToFileURL(html).href, { waitUntil: 'load' });
await page.locator('#folder-btn').click();
await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
await page.waitForTimeout(1500);
let bad = 0;
const ok = (cond, what) => { console.log((cond ? '  ok ' : '  NG ') + what); if (!cond) bad++; };
const tick = (ms = 300) => page.waitForTimeout(ms);
await page.locator('#sidebar').getByText('A.TXT').first().click();
await tick(800);
const cur = () => page.evaluate(() => (document.querySelector('#sidebar .selected, #sidebar [aria-selected=true]')?.textContent || '').trim());

console.log('R1 窓の中の知らせ');
await page.evaluate(() => document.getElementById('tb-fts').click()); await tick();
await page.setInputFiles('#inspect-file', { name: 'x.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n1,2\n') }); await tick(600);
const r1 = await page.evaluate(() => {
  const c = document.getElementById('toast-container'), d = document.getElementById('overlay-fts');
  const t = c?.lastElementChild; if (!t) return { has: false };
  const r = t.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2;
  c.style.pointerEvents = 'auto'; t.style.pointerEvents = 'auto';
  const top = document.elementFromPoint(x, y);
  c.style.pointerEvents = 'none';
  return { has: true, inDialog: d.contains(c), visible: !!top && t.contains(top) };
});
ok(r1.has && r1.inDialog, '知らせは開いている窓の中');
ok(r1.visible, '知らせが窓に隠れていない');

console.log('R2 選択欄の一覧のキー');
await page.click('#fts-scope'); await tick();
const pick = () => page.evaluate(() => ({ dlg: document.getElementById('overlay-fts').open, open: document.getElementById('fts-scope').matches(':open') }));
let s = await pick();
ok(s.open, '一覧が開く');
await page.keyboard.press('Escape'); await tick();
s = await pick();
ok(!s.open && s.dlg, 'Esc は一覧だけを閉じ、窓は残る');
await page.keyboard.press('Escape'); await tick();
s = await pick();
ok(!s.dlg, 'もう 1 度の Esc で窓が閉じる');
// 窓の外の選択欄 (ページの選択欄を見えるようにして使う)
await page.evaluate(() => { const sel = document.getElementById('page-select'); sel.hidden = false; sel.innerHTML = '<option>1</option><option>2</option><option>3</option>';
  let p = sel.parentElement; while (p) { if (p.hidden) p.hidden = false; if (getComputedStyle(p).display === 'none') p.style.display = 'flex'; p = p.parentElement; } });
await tick(200);
const before = await cur();
await page.click('#page-select'); await tick();
await page.keyboard.press('ArrowRight'); await tick(600);
ok(await cur() === before, '一覧を開いたままの → で裏のファイルが変わらない');
await page.keyboard.press('ArrowDown'); await tick();
await page.keyboard.press('Space'); await tick(600);
ok(await cur() === before, 'Space で裏のファイルが変わらない');
ok(await page.evaluate(() => document.getElementById('page-select').value) === '2', 'Space で一覧の行を選べる');
await browser.close();
console.log(bad ? 'NG ' + bad + ' 件' : 'すべて合格');
process.exit(bad ? 1 : 0);
