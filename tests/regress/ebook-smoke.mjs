// 【追加 0.12391】EPUB でない電子書籍の煙試験: 漫画の書庫 (CBZ・CBR)・青空文庫のテキスト・MOBI・AZW3 を開き、ページと章・縦書き・目次・
// 「横書き」「文字のまま」・著作権保護の案内・本文で探す・縮小画像を確かめる。見本は tests/fixtures/ebook-make.mjs がその場で作る
//   node tests/regress/ebook-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
//   Edge が無いときは QD_BROWSER に Chrome などの実行ファイルを入れる
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { AOZORA_TEXT, azw3, cbr, cbz, mobi } from '../fixtures/ebook-make.mjs';
import { png } from '../fixtures/epub-make.mjs';

const html = process.argv[2], shots = process.argv[3];
if (shots) fs.mkdirSync(shots, { recursive: true });
const files = Object.entries({
  'a.cbz': cbz(), 'b.cbr': cbr(), 'c.txt': Buffer.from(AOZORA_TEXT), 'd.txt': Buffer.from('ふつうの文章。《印》はあるが本ではない。'), 'e.mobi': mobi(17480),
  'f.azw3': azw3(), 'g.azw3': azw3({ fixed: true }), 'h.azw': mobi(2, true), 'fig1_01.png': png(40, 60, [10, 120, 200])
}).map(([name, b]) => ({ name, b64: b.toString('base64') }));

const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail && !ok ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  const outside = [];
  await ctx.route(/^https?:/, r => { outside.push(r.request().url()); return r.abort(); });
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.addInitScript(files => {
    window.showDirectoryPicker = async () => {
      const list = files.map(f => new File([Uint8Array.fromBase64 ? Uint8Array.fromBase64(f.b64) : Uint8Array.from(atob(f.b64), c => c.charCodeAt(0))], f.name, { lastModified: 0 }));
      return { kind: 'directory', name: 'PC', async *values() { for (const f of list) yield { kind: 'file', name: f.name, getFile: async () => f }; } };
    };
  }, files);
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  const st = () => page.evaluate(() => {
    const sh = document.getElementById('epub-host').shadowRoot, q = s => sh?.querySelector(s), shown = id => getComputedStyle(document.getElementById(id)).display !== 'none';
    const body = q('.epub-body');
    return {
      book: shown('view-epub'), text: shown('view-text'), plain: shown('view-text') ? document.getElementById('view-text').textContent : '',
      wm: body ? getComputedStyle(body).writingMode : '', body: body ? body.textContent : '',
      imgs: sh ? Array.from(sh.querySelectorAll('img')).map(i => i.complete && i.naturalWidth + 'x' + i.naturalHeight) : [],
      missing: sh ? Array.from(sh.querySelectorAll('.epub-missing')).map(e => e.textContent) : [], rt: sh ? sh.querySelectorAll('rt').length : 0,
      h1: q('h1') ? getComputedStyle(q('h1')).color : '', scale: q('.epub-fixed-page')?.style.transform || '',
      toc: Array.from(document.getElementById('epub-toc').options).slice(1).map(o => o.textContent), title: document.getElementById('epub-title').textContent,
      bar: document.getElementById('page-bar').classList.contains('show') ? document.getElementById('page-kind').textContent + ' ' + document.getElementById('page-select').value + ' ' + document.getElementById('page-total').textContent : '',
      yoko: shown('epub-yoko'), raw: shown('epub-raw'), sb: document.getElementById('statusbar').textContent,
      msg: shown('view-unsupported') ? document.getElementById('unsupported-main').textContent : ''
    };
  });
  const open = async n => { await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), n); await page.waitForTimeout(700); if (shots) await page.screenshot({ path: path.join(shots, n + '.png') }); return st(); };
  const go = async i => { await page.evaluate(i => { const s = document.getElementById('page-select'); s.selectedIndex = i; s.dispatchEvent(new Event('change', { bubbles: true })); }, i); await page.waitForTimeout(400); return st(); };
  const j = JSON.stringify;

  let s = await open('a.cbz');
  check('CBZ: 名前の数の順の 1 ページ目・題名・右開き', s.book && s.bar === 'ページ 0 / 4' && s.imgs[0] === '40x60' && /試験の漫画 3/.test(s.title) && /右開き/.test(s.sb), j(s));
  s = await go(1);
  check('CBZ: 2 ページ目', s.imgs[0] === '60x40', j(s.imgs));
  s = await open('b.cbr');
  check('CBR', s.book && s.imgs[0] === '40x60' && s.bar === 'ページ 0 / 4', j(s));

  s = await open('c.txt');
  check('青空文庫: 縦書きの本の形・ルビ・目次', s.book && s.wm === 'vertical-rl' && s.rt >= 2 && s.toc.some(t => /はじまり/.test(t)) && s.yoko && s.raw, j(s));
  check('青空文庫: 同じフォルダーの挿絵', s.imgs.includes('40x60') && !s.missing.length, j([s.imgs, s.missing]));
  await page.click('#epub-yoko');
  await page.waitForTimeout(400);
  s = await st();
  check('青空文庫: 横書き', s.wm === 'horizontal-tb', s.wm);
  await page.click('#epub-yoko');
  await page.click('#epub-raw');
  await page.waitForTimeout(700);
  s = await st();
  check('青空文庫: 文字のまま', s.text && !s.book && s.plain.includes('《しけん》'), j([s.text, s.book]));
  await page.click('#dock-text-btn');   // 文字の操作の帯は、操作盤のボタンで開く
  await page.click('#text-mode-table');
  await page.waitForTimeout(700);
  s = await st();
  check('青空文庫: 本に戻す', s.book && !s.text && s.wm === 'vertical-rl', j([s.text, s.book, s.wm]));
  s = await open('d.txt');
  check('ふつうの文字のファイルは文字のまま', s.text && !s.book, j([s.text, s.book]));

  s = await open('e.mobi');
  check('MOBI: 本文・画像・目次', s.book && /一章の文。/.test(s.body) && s.imgs[0] === '40x60' && j(s.toc) === j(['第一章', '第二章 & 終わり']) && s.bar === '章 0 / 3' && !s.yoko && !s.raw, j(s));
  await page.evaluate(() => Array.from(document.getElementById('epub-host').shadowRoot.querySelectorAll('a')).find(a => a.textContent === '二章へ').click());
  await page.waitForTimeout(500);
  s = await st();
  check('MOBI: 本の中のリンク', s.bar === '章 1 / 3' && /二章の文。/.test(s.body), j(s.bar));
  s = await open('f.azw3');
  check('AZW3: 縦書き・CSS・ルビ', s.book && s.wm === 'vertical-rl' && s.h1 === 'rgb(170, 0, 0)' && s.rt === 1 && s.toc.length === 3, j(s));
  s = await go(1);
  check('AZW3: 2 章目の画像', s.imgs.includes('40x60') && /おわり/.test(s.body), j(s));
  s = await open('g.azw3');
  check('AZW3: 固定レイアウト', /^scale\(/.test(s.scale) && s.bar === 'ページ 0 / 2', j([s.scale, s.bar]));
  s = await open('h.azw');
  check('著作権保護の本は開かずに案内', !s.book && /著作権保護 \(DRM\)/.test(s.msg), s.msg);

  // 本文で探す: ルビを挟んだ語が見つかり、押すとその章へ
  const find = async q => {
    await page.evaluate(() => document.getElementById('tb-fts').click());
    await page.fill('#fts-q', q);
    await page.click('#fts-go');
    await page.waitForFunction(() => document.getElementById('fts-go').textContent === '探す' && document.querySelector('#fts-list .fts-hit'), null, { timeout: 15000 }).catch(() => {});
    return page.evaluate(() => Array.from(document.querySelectorAll('#fts-list .fts-hit')).map(b => b.textContent));
  };
  let hits = await find('試験の文で');
  check('本文で探す: 青空文庫 (ルビを除いて)', hits.length === 1, j(hits));
  await page.click('#fts-list .fts-hit');
  await page.waitForTimeout(1200);
  s = await st();
  check('本文で探す: 押すと本の形でその章へ', s.book && /試験/.test(s.body), j([s.book, s.bar]));
  hits = await find('二章の文');
  check('本文で探す: MOBI', hits.length === 1, j(hits));
  await page.click('#fts-list .fts-hit');
  await page.waitForTimeout(1200);
  s = await st();
  check('本文で探す: 押すと MOBI のその章へ', s.bar === '章 1 / 3', s.bar);

  // 一覧の縮小画像 (表紙の真ん中の色)
  await page.click('#tb-root');
  await page.waitForTimeout(2000);
  const tiles = await page.evaluate(async () => {
    const out = {};
    for (const n of ['a.cbz', 'b.cbr', 'e.mobi', 'f.azw3']) {
      const i = window.EDelivViewer.state.files.findIndex(f => f && f.name === n);
      const c = document.querySelector('#view-folder .gallery-item[data-preview-index="' + i + '"] canvas');
      const m = c && /url\("?([^")]+)"?\)/.exec(c.style.backgroundImage || '');
      let src = c;
      if (m) src = await createImageBitmap(await (await fetch(m[1])).blob());
      if (!src || src.width < 2) { out[n] = '無し'; continue; }
      const g = new OffscreenCanvas(src.width, src.height).getContext('2d');
      g.drawImage(src, 0, 0);
      out[n] = Array.from(g.getImageData(src.width >> 1, src.height >> 1, 1, 1).data.slice(0, 3)).join();
    }
    return out;
  });
  check('一覧に表紙の縮小画像', tiles['a.cbz'] === '255,0,0' && tiles['b.cbr'] === '255,0,0' && tiles['e.mobi'] === '200,80,60' && tiles['f.azw3'] === '60,80,200', j(tiles));
  if (shots) await page.screenshot({ path: path.join(shots, 'gallery.png') });
  check('外へ読みに行かない', outside.length === 0, j(outside));
} finally {
  await browser.close();
}
if (errors.length) { console.log('NG ' + errors.length + ' 件'); process.exit(1); }
console.log('すべて ok');
