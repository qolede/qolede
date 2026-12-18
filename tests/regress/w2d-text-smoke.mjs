// 【追加 0.9451】W2D の読み取りを部品 (rust/kernels の w2d.rs) に移した版を、ブラウザーの画面で確かめる煙試験。
// ASCII でない文字 (Shift_JIS・UTF-8) は部品が JS の decodeShortText を呼んで読む (kernels.ts の js_text_decode)。
// その道が本体の画面 (CAD の Worker) でも動き、日本語の文字と画層の名前が読めることを確かめる。
// 使い方: QD_BROWSER=<Chrome の場所> node tests/regress/w2d-text-smoke.mjs ../Qolede????.html
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2];
const le = (n, k) => { const a = []; for (let i = 0; i < k; i++) a.push((n >>> (8 * i)) & 255); return a; };
const asc = s => Array.from(Buffer.from(s, 'latin1'));
const SJIS_KABE = [0x95, 0xc7];   // 「壁」の Shift_JIS
const w2d = Uint8Array.from([...asc('(W2D V06.00)(Font \'x\' (Height 50))(Layer 1 \''), ...SJIS_KABE, ...asc('\')(Text 100 200 \''), ...Buffer.from('通り芯'), ...asc('\')'),
  ...asc('(Text 100 400 \''), ...SJIS_KABE, ...asc('\')'), 0x4f, ...le(0, 4), ...le(0, 4), 0x6c, ...le(0, 4), ...le(0, 4), ...le(3000, 4), ...le(0, 4), ...asc('(EndOfDWF)')]);
const data = { 'text.w2d': Buffer.from(w2d).toString('base64') };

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
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'DWF', async *values() {
      for (const n of ns) yield { kind: 'file', name: n, getFile: async () => {
        const b = atob(await window.__qdRead(n)), u = new Uint8Array(b.length);
        for (let k = 0; k < b.length; k++) u[k] = b.charCodeAt(k);
        return new File([u], n, { lastModified: 0 });
      } };
    } });
  }, Object.keys(data));
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  await page.evaluate(() => window.EDelivViewer.jumpToFileName('text.w2d'));
  await page.waitForFunction(() => { const r = window.currentCadRenderer; return r && r.doc; }, null, { timeout: 30000 });
  const got = await page.evaluate(() => JSON.stringify(window.currentCadRenderer.doc.entities()));
  check('UTF-8 の文字「通り芯」', got.includes('通り芯'), got.length + ' 字');
  check('Shift_JIS の文字と画層の名前「壁」', (got.match(/壁/g) || []).length >= 2);
  check('線も読める', /"line"|LINE/i.test(got), got.length + ' 字');
} finally { await browser.close(); }
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて ok');
process.exitCode = errors.length ? 1 : 0;
