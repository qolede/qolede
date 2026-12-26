// 【追加 0.12325】EPUB の図 (本文の SVG・SVG だけのページ) と数式 (MathML) の煙試験。見本の本は tests/fixtures/epub-make.mjs の figures がその場で作る。
// 図は img の中の SVG の画像にして出すので、スクリプトが動かないこと・外へ読みに行かないことも確かめる。
//   node tests/regress/epub-figures-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { figures } from '../fixtures/epub-make.mjs';

const html = process.argv[2], shots = process.argv[3];
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
let bad = 0;
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) bad++; };
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  const outside = [];
  await ctx.route(/^https?:/, r => { outside.push(r.request().url()); return r.abort(); });
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.addInitScript(b64 => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'PC', async *values() {
      yield { kind: 'file', name: 'f.epub', getFile: async () => new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], 'f.epub', { lastModified: 0 }) };
    } });
  }, figures().toString('base64'));
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  await page.evaluate(() => window.EDelivViewer.jumpToFileName('f.epub'));
  await page.waitForTimeout(1500);
  // img を描いて、縦横の割合の位置の色を見る
  const color = (at) => page.evaluate(async at => {
    const im = document.getElementById('epub-host').shadowRoot.querySelector('img.epub-svg');
    if (!im) return 'img が無い';
    const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
    const g = c.getContext('2d'); g.drawImage(im, 0, 0);
    return at.map(([x, y]) => { try { return Array.from(g.getImageData(c.width * x, c.height * y, 1, 1).data).join(); } catch { return 'tainted'; } }).join(' ');
  }, at);
  let v = await color([[0.5, 0.25], [0.25, 0.75], [0.75, 0.75]]);
  check('SVG だけのページ: CSS の色・本の画像・外の画像は出ない', v === '0,255,0,255 255,0,0,255 0,0,0,0', v);
  v = await page.evaluate(() => { const p = document.getElementById('epub-host').shadowRoot.querySelector('.epub-fixed-page'); return p ? p.style.width + ' ' + p.style.height : 'なし'; });
  check('固定レイアウトの大きさは viewBox', v === '300px 400px', v);
  if (shots) await page.screenshot({ path: path.join(shots, 'epub-svg-page.png') });
  await page.selectOption('#epub-toc', '1').catch(() => {});
  await page.locator('#epub-host').click({ position: { x: 20, y: 20 } });
  await page.keyboard.press('PageDown');
  await page.waitForTimeout(1200);
  v = await color([[0.95, 0.1]]);
  check('本文の SVG の図', v === '0,0,255,255', v);
  const s = await page.evaluate(() => {
    const sh = document.getElementById('epub-host').shadowRoot, im = sh.querySelector('img.epub-svg'), m = sh.querySelector('math');
    const f = m && m.querySelector('mfrac');
    return { w: im && im.getBoundingClientRect().width, alt: im && im.alt, src: im && im.src.slice(0, 5), svg: sh.querySelectorAll('svg, script, iframe').length, xss: window.__epubXss,
      ns: m && m.namespaceURI, text: m && m.textContent.replace(/\s+/g, ''), frac: f && f.children[1].getBoundingClientRect().top > f.children[0].getBoundingClientRect().top,
      on: m && (m.hasAttribute('onclick') || f.hasAttribute('href')), tex: sh.querySelector('.epub-body').textContent.includes('TEXSOURCE') };
  });
  check('図の大きさは章の CSS (svg.fig) に従い、説明が付く', Math.abs(s.w - 200) < 1 && s.alt === '青い箱' && s.src === 'blob:', JSON.stringify(s));
  check('SVG・script・iframe の要素を本文に入れない', s.svg === 0, String(s.svg));
  check('数式: 接頭辞つき・かっこ (mfenced)・分数が縦に並ぶ', s.ns === 'http://www.w3.org/1998/Math/MathML' && s.text === 'a2[x;y,z)' && s.frac === true, JSON.stringify([s.text, s.frac]));
  check('数式の注記 (TeX)・on〜・リンクを通さない', s.on === false && s.tex === false);
  check('スクリプトは動かない', s.xss === undefined, String(s.xss));
  check('外へ読みに行かない', outside.length === 0, outside.join(' '));
  if (shots) await page.screenshot({ path: path.join(shots, 'epub-figures.png') });
} finally { await browser.close(); }
console.log(bad ? bad + ' 件 NG' : '全部 ok');
process.exit(bad ? 1 : 0);
