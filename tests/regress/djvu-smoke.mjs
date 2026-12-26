// 【追加 0.17151】DjVu の表示の煙試験 (xdw-smoke.mjs と同じ作り)。見本のフォルダの .djvu・.djv を順に開き、ページの絵が出ること、
// ページ送り・縮小画像・属性の欄・文字の層の検索を確かめる。見本はリポジトリに入れない。
//   QD_FIND=<探す文字> node tests/regress/djvu-smoke.mjs <Qolede0NNN.html か dist/index.html> <見本のフォルダ> [画面を撮るフォルダ]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], dir = process.argv[3], shots = process.argv[4];
const names = fs.readdirSync(dir).filter(f => /\.(djvu|djv)$/i.test(f)).sort();
// 開けるはずのものか: 先頭の印があり、ページが別々のファイルに分かれた作り (DIRM の初めのビットが 0) でない
const head = names.map(n => { const b = fs.readFileSync(path.join(dir, n)), d = b.indexOf('DIRM'); return b.toString('latin1', 0, 8) === 'AT&TFORM' && !(d > 0 && d < 40 && !(b[d + 8] & 0x80)); });
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch({ ...(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER } : { channel: 'msedge' }), headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.exposeFunction('__qdRead', i => fs.readFileSync(path.join(dir, names[i])).toString('base64'));
  await page.addInitScript(names => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'DJVU', async *values() {
      for (let i = 0; i < names.length; i++) yield { kind: 'file', name: names[i], getFile: async () => {
        const b = atob(await window.__qdRead(i)), u = new Uint8Array(b.length);
        for (let k = 0; k < b.length; k++) u[k] = b.charCodeAt(k);
        return new File([u], names[i], { lastModified: 0 });
      } };
    } });
  }, names);
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 60000 });
  // 一覧の縮小画像 (フォルダを選ぶ)
  for (let i = 0; i < names.length; i++) {
    const n = names[i];
    const t0 = Date.now();
    const before = await page.evaluate(() => document.getElementById('view-image').getAttribute('src'));
    await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), n);
    const r = await page.waitForFunction(before => {
      const img = document.getElementById('view-image'), u = document.getElementById('view-unsupported');
      const src = img && img.getAttribute('src');
      if (img && img.style.display === 'block' && src && src !== before && src.startsWith('blob:') && img.complete && img.naturalWidth) return { ok: true, w: img.naturalWidth, h: img.naturalHeight };
      if (u && u.style.display === 'flex') return { ok: false, msg: document.getElementById('unsupported-main').textContent };
      return null;
    }, before, { timeout: 180000 }).then(h => h.jsonValue()).catch(e => ({ ok: false, msg: 'timeout ' + e.message.slice(0, 80) }));
    const ms = Date.now() - t0;
    let ink = 0;
    if (r.ok) ink = await page.evaluate(() => {
      const img = document.getElementById('view-image'), c = document.createElement('canvas');
      const k = Math.min(1, 600 / Math.max(img.naturalWidth, img.naturalHeight));
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      const g = c.getContext('2d'); g.drawImage(img, 0, 0, c.width, c.height);
      const d = g.getImageData(0, 0, c.width, c.height).data; let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] < 200 || d[i + 1] < 200 || d[i + 2] < 200) n++;
      return n / (c.width * c.height);
    });
    const pages = await page.evaluate(() => { const b = document.getElementById('page-bar'); const s = b && getComputedStyle(b).display !== 'none' ? b.querySelector('select') : null; return s ? s.options.length : 1; });
    if (!head[i]) { check(n + ' (開けないファイル) は理由を出す', !r.ok && /DjVu/.test(r.msg || ''), (r.msg || '').slice(0, 80)); continue; }
    check(n, r.ok && ink > 0.002, r.ok ? `${r.w}×${r.h} 黒み ${(ink * 100).toFixed(1)}% ${pages} ページ ${ms} ms` : r.msg);
    if (shots && r.ok) await page.screenshot({ path: path.join(shots, n.replace(/[^\w.-]+/g, '_') + '.png') });
  }
  // ページ送り (いちばんページの多い文書で)・属性の欄・一覧の縮小画像
  const multi = names.filter((n, i) => head[i]).map(n => [n, fs.statSync(path.join(dir, n)).size]).sort((a, b) => b[1] - a[1]).map(x => x[0])[0];
  if (multi) {
    await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), multi);
    await page.waitForFunction(() => { const s = document.getElementById('page-select'); return s && s.options.length > 1; }, null, { timeout: 120000 }).catch(() => {});
    const total = await page.evaluate(() => document.getElementById('page-select').options.length);
    const src1 = await page.evaluate(() => document.getElementById('view-image').getAttribute('src'));
    await page.locator('#page-next').click();
    const moved = await page.waitForFunction(s => { const img = document.getElementById('view-image'); return img.getAttribute('src') !== s && img.complete && img.naturalWidth > 0 && document.getElementById('page-select').value === '1'; }, src1, { timeout: 60000 }).then(() => true).catch(() => false);
    check('次のページへ送れる (' + multi + '、' + total + ' ページ)', total > 1 && moved);
    await page.keyboard.press('a');
    const attr = await page.waitForFunction(() => /DjVu/.test(document.body.innerText) && /ページ数/.test(document.body.innerText), null, { timeout: 20000 }).then(() => true).catch(() => false);
    check('属性の欄に DjVu の形式・ページ数', attr);
    if (shots) await page.screenshot({ path: path.join(shots, 'zz-attr.png') });
  }
  // 文字の層の検索 (QD_FIND の文字を探し、結果を押すとそのページへ送る)
  if (process.env.QD_FIND) {
    await page.evaluate(() => document.getElementById('tb-fts').click());
    await page.locator('#fts-q').fill(process.env.QD_FIND);
    await page.locator('#fts-go').click();
    await page.waitForSelector('#fts-list .fts-hit', { timeout: 60000 }).catch(() => {});
    await page.waitForFunction(() => document.getElementById('fts-go').textContent === '探す', null, { timeout: 60000 }).catch(() => {});
    const hit = page.locator('#fts-list .fts-hit').last(), hits = await page.locator('#fts-list .fts-hit').count();
    check('文字の層を探せる', hits > 0, await page.locator('#fts-summary').textContent());
    if (shots) await page.screenshot({ path: path.join(shots, 'zz-find.png') });
    if (hits) {
      const want = parseInt(await hit.locator('.fts-where').textContent(), 10);
      await hit.click();
      const at = await page.waitForFunction(w => { const s = document.getElementById('page-select'); return s && Number(s.value) + 1 === w; }, want, { timeout: 30000 }).then(() => true).catch(() => false);
      check('結果を押すとそのページへ送る', at, want + ' ページ');
    }
  }
  await page.locator('#up-btn, button:has-text("上へ")').first().click().catch(() => {});
  const want = Math.min(3, head.filter(Boolean).length);
  const thumbs = await page.waitForFunction(want => { const n = [...document.querySelectorAll('.gallery-item img')].filter(i => i.complete && i.naturalWidth > 0).length; return n >= want ? n : null; }, want, { timeout: 60000 }).then(h => h.jsonValue()).catch(() => 0);
  check('一覧の縮小画像を描く', thumbs >= want, thumbs + ' 枚');
  if (shots) await page.screenshot({ path: path.join(shots, 'zz-gallery.png') });
} finally { await browser.close(); }
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて ok');
process.exit(errors.length ? 1 : 0);
