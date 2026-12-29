// 【追加 0.1244】ツールバーから開く欄 (⚙ 設定・「…」その他・印刷) をブラウザのポップオーバーにしたので、開け閉めを実際に押して確かめる。
//   node tests/regress/popover-1244.mjs <HTML>
// 確かめること: ボタンで開く・もう一度押すと閉じる (外を押した扱いで閉じて開き直さない)・外を押すと閉じる・Esc で閉じてボタンへ戻る・
// ほかの欄を開くと前の欄が閉じる・閉じたら aria-expanded が false に戻る・開いた欄は最前面 (:popover-open)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const base = process.env.QD_BASE || path.resolve(here, '../../..');
const html = path.resolve(process.argv[2]);
const files = ['PHOTO/P0000001.JPG', 'PHOTO/P0000002.JPG'];
const browser = await chromium.launch({ executablePath: process.env.QD_BROWSER || undefined });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ja-JP' });
await ctx.route(/^https?:/, r => r.abort());
const page = await ctx.newPage();
const data = files.map(f => fs.readFileSync(path.resolve(base, f)).toString('base64'));
const names = files.map(f => path.basename(f));
await page.exposeFunction('__qdRead', i => data[i]);
await page.addInitScript((names) => {
  window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'POP', async *values() {
    for (let i = 0; i < names.length; i++) yield { kind: 'file', name: names[i], getFile: async () => {
      const b = atob(await window.__qdRead(i)), u = new Uint8Array(b.length);
      for (let k = 0; k < b.length; k++) u[k] = b.charCodeAt(k);
      return new File([u], names[i], { lastModified: 0 });
    } };
  } });
}, names);
await page.goto(pathToFileURL(html).href, { waitUntil: 'load' });
await page.locator('#folder-btn').click();
await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
await page.waitForTimeout(1500);

let bad = 0;
const ok = (cond, what) => { console.log((cond ? '  ok ' : '  NG ') + what); if (!cond) bad++; };
const state = (id) => page.evaluate(id => { const p = document.getElementById(id); return p ? { hidden: p.hidden, open: p.matches(':popover-open') } : null; }, id);
const exp = (id) => page.evaluate(id => document.getElementById(id)?.getAttribute('aria-expanded'), id);
const isOpen = async (id) => { const s = await state(id); return !!s && !s.hidden && s.open; };
const isClosed = async (id) => { const s = await state(id); return !!s && s.hidden && !s.open; };
const tick = () => page.waitForTimeout(250);

for (const [pop, btn] of [['settings-pop', 'tb-settings'], ['more-pop', 'tb-more'], ['print-pop', 'tb-print']]) {
  console.log(pop);
  const visible = await page.evaluate(id => { const b = document.getElementById(id); return !!b && b.getClientRects().length > 0; }, btn);
  const press = () => visible ? page.locator('#' + btn).click() : page.evaluate(id => document.getElementById(id).click(), btn);
  await press(); await tick();
  ok(await isOpen(pop), 'ボタンで開く (最前面)');
  ok(await exp(btn) === 'true', 'aria-expanded=true');
  if (visible) {
    await press(); await tick();
    ok(await isClosed(pop), 'もう一度押すと閉じる');
    ok(await exp(btn) === 'false', 'aria-expanded=false');
    await press(); await tick();
  }
  // 【修正】決まった位置 (640, 500) を押すと、縦横に大きい設定の欄はその中に当たって閉じない。欄の外側を欄の位置から選ぶ
  const x = await page.evaluate(id => { const r = document.getElementById(id).getBoundingClientRect(); return r.left > 40 ? r.left / 2 : (r.right + innerWidth) / 2; }, pop);
  await page.mouse.click(x, 500); await tick();
  ok(await isClosed(pop), '外を押すと閉じる');
  ok(await exp(btn) === 'false', '外を押した後 aria-expanded=false');
  await press(); await tick();
  await page.keyboard.press('Escape'); await tick();
  ok(await isClosed(pop), 'Esc で閉じる');
  ok(await exp(btn) === 'false', 'Esc の後 aria-expanded=false');
  if (visible && pop !== 'print-pop') ok(await page.evaluate(() => document.activeElement && document.activeElement.id) === btn, 'Esc の後フォーカスはボタン');
}
console.log('ほかの欄を開くと閉じる');
await page.locator('#tb-settings').click(); await tick();
await page.evaluate(() => document.getElementById('tb-print').click()); await tick();
ok(await isClosed('settings-pop'), '印刷を開くと設定が閉じる');
ok(await isOpen('print-pop'), '印刷は開いている');
ok(await exp('tb-settings') === 'false', '設定の aria-expanded=false');
await page.keyboard.press('Escape'); await tick();
console.log('「…」の項目から印刷');
await page.locator('#tb-more').click(); await tick();
const item = page.locator('#more-pop button[data-for="tb-print"]:not([hidden])');
if (await item.count()) {
  await item.click(); await tick();
  ok(await isClosed('more-pop'), '「…」は閉じる');
  ok(await isOpen('print-pop'), '印刷が開く');
  await page.keyboard.press('Escape'); await tick();
} else { await page.keyboard.press('Escape'); await tick(); }
await browser.close();
console.log(bad ? 'NG ' + bad + ' 件' : 'すべて合格');
process.exit(bad ? 1 : 0);
