// EPUB の表示の煙試験 (0.1140・0.1141): 見本の本 (tests/fixtures/epub-make.mjs がその場で作る) を開き、縦書き・ルビ・画像・目次・章送り・
// 本の中のリンク・消毒 (スクリプト・外の画像・url( の CSS)・入れ物の外に出ないこと・DRM の案内・EPUB 2・固定レイアウトを確かめる。
//   node tests/regress/epub-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
//   Edge が無いときは QD_BROWSER に Chrome などの実行ファイルを入れる
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { drm, epub2, fixed, vertical } from '../fixtures/epub-make.mjs';

const html = process.argv[2], shots = process.argv[3];
if (shots) fs.mkdirSync(shots, { recursive: true });
const files = [
  { name: 'a-縦書き.epub', b64: vertical().toString('base64') },
  { name: 'b-two.epub', b64: epub2().toString('base64') },
  { name: 'c-drm.epub', b64: drm().toString('base64') },
  { name: 'd-固定.epub', b64: fixed().toString('base64') }
];

const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  const outside = [];
  await ctx.route(/^https?:/, r => { outside.push(r.request().url()); return r.abort(); });
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  page.on('popup', p => { outside.push('popup ' + p.url()); });
  await page.addInitScript(files => {
    window.open = (u) => { window.__opened = String(u); return null; };
    window.showDirectoryPicker = async () => {
      const list = files.map(f => {
        const s = atob(f.b64), u = new Uint8Array(s.length);
        for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
        return new File([u], f.name, { lastModified: 0 });
      });
      return { kind: 'directory', name: 'PC', async *values() { for (const f of list) yield { kind: 'file', name: f.name, getFile: async () => f }; } };
    };
  }, files);
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  const open = async n => { await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), n); await page.waitForTimeout(1200); };
  const shot = async n => { if (shots) await page.screenshot({ path: path.join(shots, n + '.png') }); };
  const st = () => page.evaluate(() => {
    const host = document.getElementById('epub-host'), sh = host.shadowRoot;
    const sc = sh && sh.querySelector('.epub-scroll');
    const body = sh && sh.querySelector('.epub-body');
    const hr = host.getBoundingClientRect();
    const trap = sh && sh.querySelector('.trap');
    const tr = trap ? trap.getBoundingClientRect() : null;
    const h1 = sh && sh.querySelector('h1');
    const bad = sh && sh.querySelector('.bad');
    return {
      disp: getComputedStyle(document.getElementById('view-epub')).display,
      vertical: !!(sc && sc.classList.contains('is-vertical')),
      wm: body ? getComputedStyle(body).writingMode : '',
      sl: sc ? sc.scrollLeft : 0, st: sc ? sc.scrollTop : 0, sw: sc ? sc.scrollWidth - sc.clientWidth : 0,
      font: sc ? sc.style.fontSize : '',
      rt: sh ? sh.querySelectorAll('ruby rt').length : 0,
      imgs: sh ? Array.from(sh.querySelectorAll('img')).map(i => (i.getAttribute('src') || '').slice(0, 5) + ':' + (i.complete && i.naturalWidth > 0)) : [],
      missing: sh ? Array.from(sh.querySelectorAll('.epub-missing')).map(e => e.textContent) : [],
      bad: sh ? ['script', 'iframe', 'form', 'input', 'svg', '[onclick]', 'a[href]'].filter(q => sh.querySelector(q)) : [],
      evilStyle: sh && sh.getElementById('evil') ? sh.getElementById('evil').getAttribute('style') || '' : '(なし)',
      h1bg: h1 ? getComputedStyle(h1).backgroundImage : '',
      badBg: bad ? getComputedStyle(bad).backgroundImage : 'none',
      tcy: sh && sh.querySelector('.tcy') ? getComputedStyle(sh.querySelector('.tcy')).textCombineUpright : '',
      // fixed の箱は入れ物 (contain: strict) が起点になり、入れ物の外には描かれない (入れ物の外の点を押しても本文に当たらない)
      trapIn: tr ? (Math.abs(tr.left - hr.left) < 2 && Math.abs(tr.top - hr.top) < 2 && document.elementFromPoint(hr.left + 5, hr.top - 5) !== host &&
        (hr.bottom + 5 >= innerHeight || document.elementFromPoint(hr.left + 5, hr.bottom + 5) !== host)) : null,
      s2: sh && sh.getElementById('s2') ? (() => { const r = sh.getElementById('s2').getBoundingClientRect(); return r.top >= hr.top - 2 && r.bottom <= hr.bottom + 2 && r.left >= hr.left - 2 && r.right <= hr.right + 2; })() : null,
      toc: Array.from(document.getElementById('epub-toc').options).map(o => o.textContent),
      tocVal: document.getElementById('epub-toc').value,
      title: document.getElementById('epub-title').textContent,
      bar: document.getElementById('page-bar').classList.contains('show') ? document.getElementById('page-kind').textContent + ' ' + document.getElementById('page-select').value + ' ' + document.getElementById('page-total').textContent : '',
      sb: (document.getElementById('statusbar') || {}).textContent || '',
      msg: getComputedStyle(document.getElementById('view-unsupported')).display !== 'none' ? document.getElementById('unsupported-main').textContent : '',
      xss: window.__epubXss, appFixed: getComputedStyle(document.body).position,
      fixedPage: sh && sh.querySelector('.epub-fixed-page') ? sh.querySelector('.epub-fixed-page').style.transform : ''
    };
  });

  // ---- 縦書きの本 ----
  await open('a-縦書き.epub');
  await page.waitForTimeout(500);
  let s = await st();
  check('EPUB を開く', s.disp === 'flex' && !s.msg, s.msg);
  check('縦書き (箱も縦・右から)', s.vertical && s.wm === 'vertical-rl' && Math.abs(s.sl) < 2 && s.sw > 100, JSON.stringify({ wm: s.wm, sl: s.sl, sw: s.sw }));
  check('ルビ', s.rt === 2, String(s.rt));
  check('縦中横 (-epub-text-combine)', s.tcy === 'all', s.tcy);
  check('画像は書庫の blob: だけ (img 2 枚: 本文と SVG の表紙)', s.imgs.length === 2 && s.imgs.every(x => x === 'blob::true'), JSON.stringify(s.imgs));
  check('外の画像・無い画像は札にする', s.missing.length === 2 && s.missing.some(t => t.includes('外の画像')) && s.missing.some(t => t.includes('無い画像')), JSON.stringify(s.missing));
  check('スクリプト・iframe・form・SVG・on〜・生の href を通さない', s.bad.length === 0, JSON.stringify(s.bad));
  check('style 属性の url( を捨てる', s.evilStyle === '', s.evilStyle);
  check('CSS の url( は書庫の blob: に替える', /^url\("blob:/.test(s.h1bg), s.h1bg);
  check('CSS の \\75 rl( (url の書き換え) を捨てる', s.badBg === 'none', s.badBg);
  check('スクリプトは動かない', s.xss === undefined);
  check('目次 (nav)', JSON.stringify(s.toc) === JSON.stringify(['目次…', '第一章　はじまり', '第二章', '　二節']) && s.tocVal === '0', JSON.stringify(s.toc));
  check('表題', s.title === '縦書きの試験本', s.title);
  check('下端の帯は「章」', s.bar === '章 0 / 2', s.bar);
  check('状態の欄に章と縦書き', /章\s*1 \/ 2/.test(s.sb) && /縦書き/.test(s.sb), s.sb.slice(0, 120));
  await shot('epub-vertical');
  // 属性の欄
  const attr = await page.evaluate(() => document.getElementById('overlay-attr').textContent);
  check('属性の欄に表題・著者・レイアウト', /表題\s*縦書きの試験本/.test(attr) && /著者\s*作者/.test(attr) && /リフロー・縦書き・右開き/.test(attr), attr.slice(0, 200));
  // PageDown で左へ送る
  await page.locator('#epub-host').click({ position: { x: 600, y: 300 } });
  await page.keyboard.press('PageDown');
  await page.waitForTimeout(200);
  s = await st();
  check('PageDown で縦書きの本文を左へ送る', s.sl < -100, String(s.sl));
  // 文字の大きさ
  await page.keyboard.press('+');
  await page.waitForTimeout(100);
  s = await st();
  check('+ で文字を大きく', s.font === '125%', s.font);
  await page.keyboard.press('0');
  // 本の中のリンク
  await page.evaluate(() => { const a = Array.from(document.getElementById('epub-host').shadowRoot.querySelectorAll('a')).find(x => x.textContent === '第二章の二節へ'); a.click(); });
  await page.waitForTimeout(900);
  s = await st();
  check('本の中のリンクで次の章の節へ', s.bar === '章 1 / 2' && s.s2 === true && s.tocVal === '1', JSON.stringify({ bar: s.bar, s2: s.s2 }));
  check('position: fixed は入れ物の外に出ない', s.trapIn === true && s.appFixed !== 'fixed', String(s.trapIn));
  await shot('epub-ch2');
  // 章の初めで PageUp → 前の章の終わり
  await page.evaluate(() => { const sc = document.getElementById('epub-host').shadowRoot.querySelector('.epub-scroll'); sc.scrollLeft = 0; sc.scrollTop = 0; });
  await page.locator('#epub-host').click({ position: { x: 600, y: 300 } });
  await page.keyboard.press('PageUp');
  await page.waitForTimeout(900);
  s = await st();
  check('章の初めで PageUp を押すと前の章の終わりへ', s.bar === '章 0 / 2' && Math.abs(Math.abs(s.sl) - s.sw) < 4, JSON.stringify({ bar: s.bar, sl: s.sl, sw: s.sw }));
  // 目次で飛ぶ
  await page.selectOption('#epub-toc', '2');
  await page.waitForTimeout(900);
  s = await st();
  check('目次から二節へ', s.bar === '章 1 / 2' && s.s2 === true, JSON.stringify({ bar: s.bar, s2: s.s2 }));
  await page.evaluate(() => { const a = Array.from(document.getElementById('epub-host').shadowRoot.querySelectorAll('a')).find(x => x.textContent === '第一章へ戻る'); a.click(); });
  await page.waitForTimeout(900);
  await page.evaluate(() => { const a = Array.from(document.getElementById('epub-host').shadowRoot.querySelectorAll('a')).find(x => x.textContent === '外のリンク'); a.click(); });
  await page.waitForTimeout(200);
  const opened = await page.evaluate(() => window.__opened);
  check('外のリンクは別の窓で開く (アプリの窓は移らない)', opened === 'https://example.invalid/x' && /\.html$/.test(new URL(page.url()).pathname), String(opened));

  // ---- EPUB 2 (横書き) ----
  await open('b-two.epub');
  s = await st();
  check('EPUB 2 を横書きで開く', s.disp === 'flex' && !s.vertical && s.wm === 'horizontal-tb' && !s.msg, s.msg);
  check('NCX の目次', JSON.stringify(s.toc) === JSON.stringify(['目次…', 'Chapter One', '　Part A', 'Chapter Two']), JSON.stringify(s.toc));
  await shot('epub2');

  // ---- DRM ----
  await open('c-drm.epub');
  s = await st();
  check('DRM の本は開かずに案内', s.disp === 'none' && /著作権保護 \(DRM\)/.test(s.msg), s.msg);

  // ---- 固定レイアウト ----
  await open('d-固定.epub');
  s = await st();
  check('固定レイアウトはページを画面に合わせる', /^scale\(/.test(s.fixedPage) && s.bar === 'ページ 0 / 2' && s.imgs.length === 1 && s.imgs[0] === 'blob::true', JSON.stringify({ t: s.fixedPage, bar: s.bar, imgs: s.imgs }));
  await shot('epub-fixed');

  // ---- 0.1141 本文で探す (EPUB の章へ送って色を付ける) ----
  await page.evaluate(() => document.getElementById('tb-fts').click());
  await page.fill('#fts-q', '二節の文');
  await page.click('#fts-go');
  await page.waitForFunction(() => document.getElementById('fts-go').textContent === '探す' && document.querySelector('#fts-list .fts-hit'), null, { timeout: 15000 }).catch(() => {});
  const hits = await page.evaluate(() => Array.from(document.querySelectorAll('#fts-list .fts-hit')).map(b => b.textContent));
  check('本文で探すで EPUB の章の文が見つかる', hits.length === 1 && /二節/.test(hits[0]) && /二節の文/.test(hits[0]), JSON.stringify(hits));
  await page.click('#fts-list .fts-hit');
  await page.waitForTimeout(1500);
  s = await st();
  const hl = await page.evaluate(() => !!(CSS.highlights && CSS.highlights.has('epub-find')));
  check('結果を押すとその章へ送り、見つけた所に色を付ける', s.bar === '章 1 / 2' && hl, JSON.stringify({ bar: s.bar, hl }));
  await shot('epub-find');

  // ---- 0.1141 一覧の表紙の縮小画像 ----
  await page.click('#tb-root');
  await page.waitForTimeout(2500);
  // 【変更 0.4581】描き終えた縮小画像は 1 × 1 の canvas と背景の画像 (qd-thumb-frozen、0.2913〜) になるので、背景の画像の真ん中の色を見る。
  //   0.4561 までの試験は canvas の幅だけを見て「空」と NG にしていた
  const tiles = await page.evaluate(async () => {
    const files = window.EDelivViewer.state.files;
    const mid = async (c) => {
      const m = /url\("?([^")]+)"?\)/.exec(c.style.backgroundImage || '');
      if (!c.classList.contains('qd-thumb-frozen') || !m) return null;
      const bmp = await createImageBitmap(await (await fetch(m[1])).blob());
      const o = new OffscreenCanvas(bmp.width, bmp.height), g = o.getContext('2d');
      g.drawImage(bmp, 0, 0);
      const d = g.getImageData(bmp.width >> 1, bmp.height >> 1, 1, 1).data;
      return d[0] + ',' + d[1] + ',' + d[2];
    };
    const out = {};
    for (const n of ['a-縦書き.epub', 'b-two.epub', 'd-固定.epub']) {
      const i = files.findIndex(f => f && f.name === n);
      const item = document.querySelector('#view-folder .gallery-item[data-preview-index="' + i + '"]');
      if (!item) { out[n] = '無し'; continue; }
      const c = item.querySelector('canvas');
      if (!c) { out[n] = item.querySelector('.gallery-icon svg, .gallery-thumb svg') ? 'アイコン' : 'その他'; continue; }
      const fz = await mid(c);
      if (fz) { out[n] = fz; continue; }
      if (!c.width || c.width < 2) { out[n] = '空'; continue; }
      const d = c.getContext('2d').getImageData(c.width >> 1, c.height >> 1, 1, 1).data;
      out[n] = d[0] + ',' + d[1] + ',' + d[2];
    }
    return out;
  });
  check('一覧に表紙の縮小画像 (表紙の無い本はアイコン)', tiles['a-縦書き.epub'] === '220,20,20' && tiles['d-固定.epub'] === '30,160,60' && tiles['b-two.epub'] === 'アイコン', JSON.stringify(tiles));
  await shot('epub-gallery');

  check('外へ読みに行かない', outside.length === 0, JSON.stringify(outside));
} finally {
  await browser.close();
}
if (errors.length) { console.log('NG ' + errors.length + ' 件'); process.exit(1); }
console.log('すべて ok');
