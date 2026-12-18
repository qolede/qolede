// 【追加 0.9462】標準PDFを「全体」で開くときの 1 ページ目の大きさ (rust/kernels の pdf_page_size) の煙試験。
// 縦長のページ (300×400) は高さに合わせ (view=FitV)、枠より横に長いページ (1600×300) と、
// 親の /Pages から受け継いだ /Rotate 90 で横長になるページ (300×1600)は幅に合わせる (view=FitH)。大きさが分からない PDF も FitV (前と同じ)。
//   node tests/regress/pdf-fit-smoke.mjs <Qolede0NNN.html か dist/index.html>
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2];
const pdf = (pages, extra = '') => '%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 ' + extra + ' >>\nendobj\n' +
  '3 0 obj\n<< /Type /Page /Parent 2 0 R ' + pages + ' >>\nendobj\ntrailer\n<< /Size 4 /Root 1 0 R >>\n%%EOF\n';
const files = [
  { name: 'A.PDF', text: pdf('/MediaBox [0 0 300 400]'), want: 'view=FitV' },
  { name: 'B.PDF', text: pdf('/MediaBox [0 0 1600 300]'), want: 'view=FitH' },
  { name: 'C.PDF', text: pdf('/CropBox [0 0 400 300]', '/MediaBox [0 0 1600 1600] /Rotate 90'), want: 'view=FitV' },
  { name: 'D.PDF', text: pdf('', '/MediaBox [0 0 300 1600] /Rotate 90'), want: 'view=FitH' },
  { name: 'E.PDF', text: '%PDF-1.7\n%%EOF\n', want: 'view=FitV' },
].map(f => ({ ...f, b64: Buffer.from(f.text, 'latin1').toString('base64') }));
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.addInitScript(files => {
    if (window !== window.top) return;   // 中の PDF の枠 (blob:) では何もしない
    localStorage.setItem('edeliv-pdf-display', 'native');
    localStorage.setItem('edeliv-view-initial-fit', 'both');
    window.showDirectoryPicker = async () => {
      const list = files.map(f => { const s = atob(f.b64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return new File([u], f.name, { lastModified: 0 }); });
      return { kind: 'directory', name: 'PC', async *values() { for (const f of list) yield { kind: 'file', name: f.name, getFile: async () => f }; } };
    };
  }, files);
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  for (const f of files) {
    await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), f.name);
    let src = '';
    for (let i = 0; i < 40 && !src.includes('view='); i++) { await page.waitForTimeout(100); src = await page.evaluate(() => document.getElementById('view-doc')?.src || ''); }
    await page.waitForTimeout(500);   // 前のファイルの src が残っていないよう少し待って読み直す
    src = await page.evaluate(() => document.getElementById('view-doc')?.src || '');
    check(f.name + ' は ' + f.want, src.includes(f.want), src.replace(/^blob:[^#]*/, ''));
  }
  await ctx.close();
} catch (e) {
  check('例外', false, e && e.stack || String(e));
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて ok');
process.exit(errors.length ? 1 : 0);
