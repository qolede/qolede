// 【追加 0.17221】EMF・WMF の煙試験。見本のフォルダの .emf・.wmf・.emz・.wmz を順に開き、絵が出る (白だけでない) こと、
// 状態表示・属性の欄・一覧の縮小画像を確かめる。名前が zbad で始まるファイルは、開けない理由が出ることを確かめる。見本はリポジトリに入れない。
//   node tests/regress/metafile-smoke.mjs <Qolede0NNN.html か dist/index.html> <見本のフォルダ> [画面を撮るフォルダ]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], dir = process.argv[3], shots = process.argv[4];
const names = fs.readdirSync(dir).filter(f => /\.(emf|wmf|emz|wmz)$/i.test(f)).sort();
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
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'META', async *values() {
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
  let src0 = null;
  for (const n of names) {
    await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), n);
    const r = await page.waitForFunction(before => {
      const img = document.getElementById('view-image'), u = document.getElementById('view-unsupported'), src = img && img.getAttribute('src');
      if (u && u.style.display === 'flex') return { ok: false, msg: u.innerText };
      if (img && img.style.display === 'block' && src && src !== before && img.complete && img.naturalWidth) return { ok: true, src, w: img.naturalWidth, h: img.naturalHeight };
      return null;
    }, src0, { timeout: 30000 }).then(h => h.jsonValue()).catch(e => ({ ok: false, msg: 'timeout ' + e.message.slice(0, 80) }));
    if (n.startsWith('zbad')) { check(n + ' は理由を出す', !r.ok && /EMF・WMF/.test(r.msg || ''), (r.msg || '').replace(/\s+/g, ' ').slice(0, 160)); continue; }
    src0 = r.src || src0;
    const ink = !r.ok ? 0 : await page.evaluate(() => {
      const img = document.getElementById('view-image'), c = document.createElement('canvas'), k = Math.min(1, 600 / Math.max(img.naturalWidth, img.naturalHeight));
      c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const g = c.getContext('2d'); g.drawImage(img, 0, 0, c.width, c.height);
      const d = g.getImageData(0, 0, c.width, c.height).data; let m = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] < 200 || d[i + 1] < 200 || d[i + 2] < 200) m++;
      return m / (c.width * c.height);
    });
    check(n, r.ok && ink > 0.002, r.ok ? `${r.w}×${r.h} 色のある所 ${(ink * 100).toFixed(1)}%` : r.msg);
    if (shots && r.ok) await page.screenshot({ path: path.join(shots, n.replace(/[^\w.-]+/g, '_') + '.png') });
  }
  const good = names.filter(n => !n.startsWith('zbad'));
  await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), good.at(-1));
  await page.waitForTimeout(500);
  await page.keyboard.press('a');
  const attr = await page.waitForFunction(() => /命令の数/.test(document.body.innerText), null, { timeout: 20000 }).then(() => true).catch(() => false);
  check('属性の欄に命令の数', attr);
  if (shots) await page.screenshot({ path: path.join(shots, 'zz-attr.png') });
  await page.locator('#up-btn, button:has-text("上へ")').first().click().catch(() => {});
  const thumbs = await page.waitForFunction(want => { const n = [...document.querySelectorAll('.gallery-item img')].filter(i => i.complete && i.naturalWidth > 0).length; return n >= want ? n : null; }, good.length, { timeout: 20000 }).then(h => h.jsonValue()).catch(() => 0);
  check('一覧の縮小画像を描く', thumbs >= good.length, thumbs + ' 枚');
  if (shots) await page.screenshot({ path: path.join(shots, 'zz-gallery.png') });
} finally { await browser.close(); }
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて ok');
process.exit(errors.length ? 1 : 0);
