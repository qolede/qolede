// 【追加 0.1245】全面の窓を <dialog> にして showModal で開くようにしたので、開け閉めを実際に押して確かめる。
//   node tests/regress/dialog-1245.mjs <HTML>
// 確かめること: 開くと :modal (最前面・裏は操作できない)・窓の中にフォーカス・Esc で閉じる (1 回で 1 つだけ)・閉じたら :modal でない・
// 幕 (窓の外側) を押すと閉じる・ヘルプを重ねて開くと上に出て、Esc はヘルプだけを閉じる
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
  window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'DLG', async *values() {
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
const st = (id) => page.evaluate(id => { const d = document.getElementById(id); return d ? { tag: d.tagName, modal: d.matches(':modal'), open: d.open, vis: !d.hidden && getComputedStyle(d).display !== 'none', focusIn: d.contains(document.activeElement) } : null; }, id);
const tick = () => page.waitForTimeout(300);
const click = (id) => page.evaluate(id => document.getElementById(id).click(), id);
const cases = [
  ['overlay-help', () => click('tb-help')],
  ['overlay-auth', () => click('tb-auth')],
  ['overlay-fts', () => click('tb-fts')],
  ['overlay-inspect', () => click('ip-list')],
  ['overlay-readlog', () => page.evaluate(() => { const b = document.getElementById('sb-readlog'); b.hidden = false; b.click(); })],
];
for (const [id, open] of cases) {
  console.log(id);
  await open(); await tick();
  let s = await st(id);
  ok(!!s && s.tag === 'DIALOG', '<dialog>');
  ok(!!s && s.modal && s.vis, '開くと :modal で見える');
  ok(!!s && s.focusIn, 'フォーカスは窓の中');
  await page.keyboard.press('Escape'); await tick();
  s = await st(id);
  ok(!!s && !s.open && !s.vis, 'Esc で閉じる');
  // もう一度 (Esc が 2 回目でも閉じる。ブラウザの取り消しの制限で開いたまま残らない)
  await open(); await tick();
  await page.keyboard.press('Escape'); await tick();
  s = await st(id);
  ok(!!s && !s.open && !s.vis, '2 回目も Esc で閉じる');
  if (id !== 'overlay-help') {
    await open(); await tick();
    await page.mouse.click(5, 400); await tick();
    s = await st(id);
    ok(!!s && !s.open && !s.vis, '幕を押すと閉じる');
    if (s && s.vis) { await page.keyboard.press('Escape'); await tick(); }
  }
}
console.log('重ねる: 信憑性確認の上にヘルプ');
await click('tb-auth'); await tick();
await page.evaluate(() => document.getElementById('tb-help').click()); await tick();
let a = await st('overlay-auth'), h = await st('overlay-help');
ok(!!a && a.modal && !!h && h.modal, '両方 :modal');
ok(await page.evaluate(() => { const el = document.elementFromPoint(640, 400); return !!el && !!el.closest('#overlay-help'); }), 'ヘルプが上');
await page.keyboard.press('Escape'); await tick();
a = await st('overlay-auth'); h = await st('overlay-help');
ok(!!h && !h.vis && !h.open, 'Esc でヘルプが閉じる');
ok(!!a && a.vis && a.open, '信憑性確認は開いたまま');
await page.keyboard.press('Escape'); await tick();
a = await st('overlay-auth');
ok(!!a && !a.vis && !a.open, 'もう一度の Esc で信憑性確認も閉じる');
console.log('裏は操作できない');
await click('tb-fts'); await tick();
ok(await page.evaluate(() => { const el = document.elementFromPoint(20, 20); return !!el && !!el.closest('#overlay-fts'); }), '左上を押しても窓 (の幕) に当たる');
await page.keyboard.press('Escape'); await tick();
await browser.close();
console.log(bad ? 'NG ' + bad + ' 件' : 'すべて合格');
process.exit(bad ? 1 : 0);
