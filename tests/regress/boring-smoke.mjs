// ボーリング柱状図の煙試験 (0.536): BED の XML (Shift_JIS) を開き、「柱状図」を押して、描けること・縮尺の操作・文字に戻れることを確かめる。
//   node tests/regress/boring-smoke.mjs <Qolede0NNN.html か dist/index.html> <BED の XML> [画面を撮るフォルダ]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
// 【変更 0.1012】0.982 から表示の形のボタン (#text-mode-*) は操作盤の「整形 ▾」の中に入り、見えないまま押せなかった。押すのは要素の click() で行う
import { chromium } from 'playwright-core';

const html = process.argv[2], xml = process.argv[3], shots = process.argv[4];
const name = 'BED0001.XML';
const data = fs.readFileSync(xml).toString('base64');
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.exposeFunction('__qdRead', () => data);
  await page.addInitScript(n => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'BORING', async *values() {
      yield { kind: 'file', name: n, getFile: async () => {
        const b = atob(await window.__qdRead()), u = new Uint8Array(b.length);
        for (let k = 0; k < b.length; k++) u[k] = b.charCodeAt(k);
        return new File([u], n, { lastModified: 0 });
      } };
    } });
  }, name);
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), name);
  await page.waitForTimeout(1500);
  const btn = await page.evaluate(() => { const b = document.getElementById('text-mode-draw'); return { hidden: b.hidden, label: b.textContent }; });
  check('「柱状図」のボタンが出る', !btn.hidden && btn.label === '柱状図', JSON.stringify(btn));
  await page.evaluate(id => document.getElementById(id).click(), 'text-mode-draw');
  await page.waitForSelector('#view-md .bd-sheet svg', { timeout: 15000 });
  const info = await page.evaluate(() => {
    const s = document.querySelector('#view-md .bd-sheet svg');
    return { w: s.getAttribute('width'), h: +s.getAttribute('height'), texts: s.querySelectorAll('text').length, rects: s.querySelectorAll('rect').length,
      head: document.querySelector('#view-md .bd-head').textContent.slice(0, 80), layers: [...s.querySelectorAll('text')].map(t => t.textContent).filter(t => /砂|シルト|粘土|礫/.test(t)).slice(0, 4) };
  });
  console.log('   ', JSON.stringify(info));
  check('柱状図が描ける', info.texts > 50 && info.h > 300);
  check('見出しに調査名', /土質調査|B-2/.test(info.head));
  if (shots) await page.screenshot({ path: path.join(shots, 'boring-1.png') });
  await page.evaluate(() => document.querySelectorAll('#view-md .bd-bar button')[1].click());
  await page.waitForTimeout(300);
  const h2 = await page.evaluate(() => +document.querySelector('#view-md .bd-sheet svg').getAttribute('height'));
  check('縦を伸ばすと高くなる', h2 > info.h, info.h + ' → ' + h2);
  await page.evaluate(() => document.querySelectorAll('#view-md .bd-bar button')[2].click());
  await page.waitForTimeout(300);
  const h3 = await page.evaluate(() => +document.querySelector('#view-md .bd-sheet svg').getAttribute('height'));
  check('標準に戻す', h3 === info.h);
  await page.evaluate(id => document.getElementById(id).click(), 'text-mode-text');
  await page.waitForTimeout(500);
  check('「文字」に戻れる', await page.evaluate(() => !document.querySelector('#view-md .bd-sheet')));
  await page.evaluate(id => document.getElementById(id).click(), 'text-mode-draw');
  await page.waitForSelector('#view-md .bd-sheet svg', { timeout: 15000 });
  check('もう一度「柱状図」', true);
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて通りました');
process.exit(errors.length ? 1 : 0);
