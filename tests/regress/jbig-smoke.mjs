// 【追加 0.12361】JBIG・JBIG2 の煙試験: 単体のファイルと TIFF をフォルダから開き、画面の絵の画素・ページ送り・縮小画像・ファイルの情報を確かめる。
// 見本は tests/unit/jbig-12361.test.ts に埋め込んだもの (75×48) を使う。
//   node tests/regress/jbig-smoke.mjs <Qolede?????.html か dist/Qolede.html> [画面を撮るフォルダ [足す見本のフォルダ]]
//   WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const [, , html, shots, extra] = process.argv;
const here = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.resolve(here, '../unit/jbig-12361.test.ts'), 'utf8');
const sample = (k) => new RegExp('^  ' + k + ": '([^']+)'", 'm').exec(src)[1];
const data = { 'a.jbg': sample('jbg'), 'fax.jbig': sample('t85'), 'gray.bie': sample('gray'), 'file.jb2': sample('file'), 'two.jbig2': sample('two'), 'broken.jbg': Buffer.from('JBIG でない中身').toString('base64') };
if (extra) for (const n of fs.readdirSync(extra)) data[n] = fs.readFileSync(path.join(extra, n)).toString('base64');
const names = Object.keys(data);
const W = 75, black = (x, y) => ((x / 5 | 0) + (y / 7 | 0)) % 3 === 0 || ((x - 37) ** 2 + (y - 24) ** 2 < 150 && (x * y) % 4 !== 0) || x === 74;
const answer = (n, page) => (x, y) => n === 'gray.bie' ? ((x * 3 + y * 5) % 256 >> 4) * 17 : black(x, y + (page ? 24 : 0)) ? 0 : 255;
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.exposeFunction('__qdRead', n => data[n]);
  await page.addInitScript(ns => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'JBIG', async *values() {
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
  const shot = async (n) => { if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: path.join(shots, n + '.png') }); } };
  const pixels = (h) => page.waitForFunction((h) => {   // まだ見ていない 75×h の絵を待って読む
    const seen = (window.__qdSeen ||= new Set());
    const im = [...document.querySelectorAll('img')].find((i) => i.complete && i.naturalWidth === 75 && i.naturalHeight === h && i.src.startsWith('blob:') && i.offsetParent && i.offsetWidth > 60 && !i.closest('.gallery, #gallery, .thumb') && !seen.has(i.src));
    if (!im) return null;
    const cv = document.createElement('canvas'); cv.width = 75; cv.height = h;
    const g = cv.getContext('2d'); g.drawImage(im, 0, 0); seen.add(im.src);
    return Array.from(g.getImageData(0, 0, 75, h).data).filter((_, i) => i % 4 === 0);
  }, h, { timeout: 15000 }).then((r) => r.jsonValue()).catch(() => null);
  const same = (n, p, px) => { const a = answer(n, p); return !!px && px.every((v, i) => v === a(i % W, i / W | 0)); };
  for (const n of names.filter((n) => n !== 'broken.jbg' && !(extra && fs.existsSync(path.join(extra, n))))) {
    await page.evaluate((n) => window.EDelivViewer.jumpToFileName(n), n);
    const px = await pixels(48);
    check(n, same(n, 0, px), px ? '' : '絵が出ない');
    await shot(n);
  }
  await page.locator('#page-next').click({ timeout: 3000 });
  check('two.jbig2 の 2 ページ目', same('two.jbig2', 1, await pixels(24)));
  await page.locator('#attr-toggle-btn').click();
  const info = await page.waitForFunction(() => document.body.innerText.match(/JBIG2 \(ITU-T T\.88\)/)?.[0], null, { timeout: 8000 }).then(() => true).catch(() => false);
  check('ファイルの情報の形式', info);
  await shot('attr');
  await page.locator('#attr-toggle-btn').click();
  await page.evaluate(() => window.EDelivViewer.jumpToFileName('broken.jbg'));
  const msg = await page.waitForFunction(() => document.body.innerText.match(/中身が JBIG・JBIG2 ではありません[^\n]*/)?.[0], null, { timeout: 15000 }).then((r) => r.jsonValue()).catch(() => null);
  check('broken.jbg の理由', !!msg, msg || '');
  await shot('broken');
  await page.locator('button', { hasText: '一覧へ' }).first().click();
  const thumbs = await page.waitForFunction(() => { const n = [...document.querySelectorAll('img')].filter((i) => i.complete && i.naturalWidth > 0 && i.offsetParent).length; return n >= 5 ? n : null; }, null, { timeout: 15000 }).then((r) => r.jsonValue()).catch(() => 0);
  check('一覧の縮小画像', thumbs >= 5, thumbs + ' 枚');
  await shot('gallery');
  if (extra) for (const n of fs.readdirSync(extra)) { await page.evaluate((n) => window.EDelivViewer.jumpToFileName(n), n); await page.waitForTimeout(1500); await shot(n); }
} finally {
  await browser.close();
}
console.log(errors.length ? errors.length + ' 件 NG' : 'すべて ok');
process.exit(errors.length ? 1 : 0);
