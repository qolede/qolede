// 【追加 0.17171】TeX・DVI・MathML の表示の煙試験。見本 (tests/unit/tex-samples.mjs がその場で作る) のフォルダを開き、
// DVI の PDFium の画面・ページ数・画像・知らせ・縮小画像・印刷の案内・本文の検索、LaTeX のページ (\input・図・数式)・「文字」、MathML を確かめる。
//   node tests/regress/tex-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ] [ほかに見るファイルのフォルダ]
//   Edge が無いときは QD_BROWSER に Chrome などの実行ファイルを入れる
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { sampleDvi, sampleMml, samplePart, samplePng, sampleTex } from '../unit/tex-samples.mjs';

const [html, shots, extra] = process.argv.slice(2);
if (shots) fs.mkdirSync(shots, { recursive: true });
const b64 = v => Buffer.from(v).toString('base64');
const more = extra ? fs.readdirSync(extra).filter(n => /\.(dvi|tex|mml)$/.test(n)) : [];
const files = [
  { name: 'TEX/a.dvi', b64: b64(sampleDvi()) }, { name: 'TEX/a.tex', b64: b64(sampleTex) }, { name: 'TEX/sub/part.tex', b64: b64(samplePart) },
  { name: 'TEX/fig.png', b64: b64(samplePng()) }, { name: 'TEX/eq.mml', b64: b64(sampleMml) }, { name: 'TEX/bad.dvi', b64: b64('not a dvi file') },
  ...more.map(n => ({ name: 'MORE/' + n, b64: fs.readFileSync(path.join(extra, n)).toString('base64') })),
];
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  const outside = [];
  await ctx.route(/^https?:/, r => { outside.push(r.request().url()); return r.abort(); });
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.addInitScript(files => {
    const bytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const dir = (name, prefix) => ({
      kind: 'directory', name,
      async *values() {
        const seen = new Set();
        for (const f of files) {
          if (!f.name.startsWith(prefix)) continue;
          const rest = f.name.slice(prefix.length), k = rest.indexOf('/');
          if (k < 0) { const file = new File([bytes(f.b64)], rest, { lastModified: 0 }); yield { kind: 'file', name: rest, getFile: async () => file }; }
          else if (!seen.has(rest.slice(0, k))) { seen.add(rest.slice(0, k)); yield dir(rest.slice(0, k), prefix + rest.slice(0, k) + '/'); }
        }
      }
    });
    window.showDirectoryPicker = async () => dir('PC', '');
  }, files);
  page.setDefaultTimeout(8000);
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  const open = async (n, ms = 1200) => { await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), n); await page.waitForTimeout(ms); };
  const shot = async n => { if (shots) await page.screenshot({ path: path.join(shots, n + '.png') }); };
  const text = sel => page.evaluate(s => document.querySelector(s)?.textContent || '', sel);
  const shown = sel => page.evaluate(s => { const e = document.querySelector(s); return !!e && getComputedStyle(e).display !== 'none' && e.getClientRects().length > 0; }, sel);
  const ink = () => page.evaluate(() => {   // PDFium の画面に描いた画素 (赤・青と黒)
    const c = document.querySelector('#pdf-stage canvas'), g = c && c.getContext('2d');
    if (!g) return null;
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let red = 0, dark = 0, blue = 0;
    for (let i = 0; i < d.length; i += 4) { if (d[i] > 200 && d[i + 1] < 60 && d[i + 2] < 60) red++; else if (d[i + 2] > 200 && d[i] < 60 && d[i + 1] < 60) blue++; else if (d[i + 3] && d[i] < 100 && d[i + 1] < 100 && d[i + 2] < 100) dark++; }
    return { red, dark, blue };
  });

  await open('a.dvi', 3500);
  check('DVI を PDFium の画面で出す', await shown('#view-pdf'));
  const px = await ink();
  check('DVI の字と赤い罫線', !!px && px.red > 50 && px.dark > 100, JSON.stringify(px));
  check('DVI の画像 (fig.eps の代わりに fig.png)', !!px && px.blue > 1000);
  check('DVI のページ数 (帯か属性)', /2 ページ/.test(await text('#overlay-attr')), (await text('#overlay-attr')).slice(-120));
  check('無い画像の知らせ', /none\.eps/.test(await text('#overlay-attr')));
  check('標準PDF の枠には入れない', await page.evaluate(() => /about:blank$/.test(document.getElementById('view-doc').src)));
  await shot('dvi');
  await page.keyboard.press('Control+p');
  await page.waitForTimeout(400);
  check('DVI の印刷の案内', await shown('#pr-dvi-open'));
  await shot('dvi-print');
  await page.keyboard.press('Escape');

  await open('a.tex', 2000);
  const tex = await page.evaluate(() => {
    const sh = document.querySelector('#view-md .html-page-host')?.shadowRoot, q = s => sh && sh.querySelector(s);
    const im = q('img');
    return { t: sh ? sh.textContent : '', math: sh ? sh.querySelectorAll('math').length : 0, frac: (q('mfrac')?.getBoundingClientRect().height || 0), img: !!im && im.src.startsWith('blob:') && im.naturalWidth === 40, td: sh ? sh.querySelectorAll('td').length : 0 };
  });
  check('LaTeX の題と章', /試験の報告書/.test(tex.t) && /はじめに/.test(tex.t) && !/注釈は出ない/.test(tex.t));
  check('\\input の章と脚注', /別のファイルの章/.test(tex.t) && /脚注の文/.test(tex.t));
  check('LaTeX の数式', tex.math > 0 && tex.frac > 10, JSON.stringify({ math: tex.math, frac: tex.frac }));
  check('LaTeX の図と表', tex.img && tex.td === 4, JSON.stringify({ img: tex.img, td: tex.td }));
  check('出せない図の知らせ', /plan\.pdf/.test(await text('#text-note')) && /TikZ/.test(await text('#text-note')), await text('#text-note'));
  await shot('tex');
  const press = sel => page.evaluate(s => document.querySelector(s).click(), sel);   // 操作盤は使わない間は薄くなって隠れるので、画面の位置では押さない
  await press('#text-mode-text');
  await page.waitForTimeout(400);
  check('「文字」で元の文字', /\\documentclass/.test(await text('#view-text')));
  await press('#text-mode-table');

  await open('eq.mml', 1200);
  const mml = await page.evaluate(() => {
    const sh = document.querySelector('#view-md .html-page-host')?.shadowRoot, f = sh?.querySelector('mfrac');
    return { h: f ? f.getBoundingClientRect().height : 0, sqrt: !!sh?.querySelector('msqrt'), t: sh ? sh.textContent : '' };
  });
  check('MathML を数式の形で', mml.h > 20 && mml.sqrt && !/ANNOT/.test(mml.t) && /−b/.test(mml.t), JSON.stringify(mml));
  await shot('mathml');
  await open('bad.dvi', 1200);
  check('壊れた DVI の知らせ', /DVI として読めませんでした/.test(await text('#view-unsupported')), await text('#view-unsupported'));
  await shot('bad');

  await page.evaluate(() => window.EDelivViewer.jumpToFileName && document.getElementById('tb-fts')?.click());
  await page.locator('#fts-q').fill('Second');
  await page.locator('#fts-go').click();
  await page.waitForTimeout(2500);
  check('DVI の本文の検索', /a\.dvi/.test(await text('#fts-list')), (await text('#fts-list')).slice(0, 80));
  await shot('search');
  await page.locator('#fts-close').click();
  await open('a.dvi');
  await page.getByRole('button', { name: '一覧へ' }).click();
  await page.waitForTimeout(3500);
  check('一覧に DVI と TeX が並ぶ', /a\.dvi/.test(await text('#gallery-container')));
  await shot('gallery');
  for (const n of more) { await open(n, 3000); await shot('more-' + n); }
  check('外へ読みに行かない', !outside.length, outside.join(' '));
} finally { await browser.close(); }
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて ok');
process.exit(errors.length ? 1 : 0);
