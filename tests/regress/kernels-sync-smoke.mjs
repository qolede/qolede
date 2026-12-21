// 【追加 0.11381】計算の芯 (kernels) をメインスレッドで使えるかの煙試験。Chromium は 8 MB を超える wasm の
//   new WebAssembly.Module・new WebAssembly.Instance をメインスレッドで止める (起動の旗 --enable-features=WebAssemblyUnlimitedSyncCompilation
//   を付けなければ)。0.11331〜0.11363 は kernels が超えていて、本体で部品を使う所が RangeError で止まった。ここでは旗を付けずに起こし、
//   (1) ページにエラーが出ない、(2) 本体で部品を使う所 (文字のファイル・CSV を開く) でエラーが出ない、を確かめる。
//   【変更 0.11391】部品は速さ優先で組み 8 MB を超える。本体は起動の最初に非同期で組み立てて起こした部品の置き場を用意するので、
//   (3) 置き場から渡せていて空にならなかったか (EDelivViewer.kernelsPool) も見る。0.11381 の「埋め込みを同期に組み立てられる」はやめた
//   node tests/regress/kernels-sync-smoke.mjs <Qolede0NNN.html か dist/index.html>
//   ブラウザーは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2];
if (!html) { console.error('使い方: node tests/regress/kernels-sync-smoke.mjs <HTML>'); process.exit(2); }
const browser = await chromium.launch({ ...(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER } : { channel: 'msedge' }), headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message.slice(0, 200)));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|blob:/.test(m.text())) check('コンソールのエラー', false, m.text().slice(0, 200)); });
  // フォルダーを選ぶ画面の代わり: 小さな文字のファイル (Shift_JIS) と CSV
  const files = { 'a.txt': [0x82, 0xb5, 0x82, 0xaf, 0x82, 0xf1, 0x0d, 0x0a], 'b.csv': [...Buffer.from('a,b\r\n1,2\r\n')] };
  await page.addInitScript((fs) => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'K', async *values() {
      for (const [n, b] of Object.entries(fs)) yield { kind: 'file', name: n, getFile: async () => new File([new Uint8Array(b)], n, { lastModified: 0 }) };
    } });
  }, files);
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  // 本体で部品を使う所: 文字のファイル (文字コードの見分け text_encoding.rs) と CSV (csv.rs) を開く。0.11363 はここで RangeError になった
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  for (const n of ['a.txt', 'b.csv']) {
    await page.evaluate(x => window.EDelivViewer.jumpToFileName(x), n);
    await page.waitForTimeout(1500);
  }
  // 最後に開いた CSV が表になっている (文字のファイルは iframe の中なので、エラーが出ないことだけを見る)
  const shown = await page.evaluate(() => [...document.querySelectorAll('td')].some(td => td.textContent.trim() === '2'));
  check('CSV が表になった', shown);
  // 【0.11391】起こした部品の置き場 (src/common/kernels.ts) から渡せていて、空のときに求められていない
  const st = await page.evaluate(() => window.EDelivViewer.kernelsPool?.());
  check('起動時に部品を起こしておいた', !!st && st.size > 0 && st.taken > 0, JSON.stringify(st));
  check('置き場が空にならなかった', !!st && st.dry === 0, JSON.stringify(st));
  await ctx.close();
} finally { await browser.close(); }
if (errors.length) { console.log('NG ' + errors.length + ' 件'); process.exit(1); }
console.log('すべて ok');
