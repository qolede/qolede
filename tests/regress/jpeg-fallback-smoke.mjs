// 【追加 0.1503】ブラウザで描けない JPEG の予備 (TypeScript の復号) の煙試験: 組み立てた HTML でフォルダの JPEG を開き、
// 主表示に絵が出て、大きさと真ん中の画素が答え (djpeg -pnm の x.pnm を 8 ビットにしたもの) と合うことを確かめる。
//   node tests/regress/jpeg-fallback-smoke.mjs <Qolede0NNN.html> <JPEG のフォルダ (x.jpg と x.pnm)> [画面を撮るフォルダ]
// 見本は libjpeg-turbo の cjpeg で作る (例: cjpeg -arithmetic / -precision 12 / -lossless 1 -precision 16)。ブラウザは Edge。QD_BROWSER で替えられる。
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const [html, dir, shots] = process.argv.slice(2);
const names = fs.readdirSync(dir).filter(f => /\.jpe?g$/i.test(f)).sort();
const ref = n => {
  const p = path.join(dir, n.replace(/\.jpe?g$/i, '.pnm'));
  if (!fs.existsSync(p)) return null;
  const b = fs.readFileSync(p), m = /^(P[56])\s+(\d+)\s+(\d+)\s+(\d+)\s/.exec(b.subarray(0, 64).toString('latin1'));
  const w = +m[2], h = +m[3], mx = +m[4], nc = m[1] === 'P6' ? 3 : 1, off = m[0].length;
  const at = (x, y, c) => { const i = (y * w + x) * nc + c; const v = mx > 255 ? b.readUInt16BE(off + 2 * i) : b[off + i]; return Math.floor((v * 255 + (mx >> 1)) / mx); };
  const cx = w >> 1, cy = h >> 1;
  return { w, h, mid: nc === 3 ? [0, 1, 2].map(c => at(cx, cy, c)) : [0, 0, 0].map(() => at(cx, cy, 0)) };
};
if (shots) fs.mkdirSync(shots, { recursive: true });
const exe = process.env.QD_BROWSER || process.env.QD_CHROMIUM;
const browser = await chromium.launch({ ...(exe ? { executablePath: exe } : { channel: 'msedge' }), headless: true });
let ng = 0;
const check = (label, ok, detail = '') => { console.log((ok ? '  ok  ' : '  NG  ') + label + (detail ? '  ' + detail : '')); if (!ok) ng++; };
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  page.on('console', m => { if (m.type() === 'error' && !/サムネイル生成エラー|blob:/.test(m.text())) check('コンソールのエラー', false, m.text().slice(0, 200)); });
  await page.exposeFunction('__qdRead', i => fs.readFileSync(path.join(dir, names[i])).toString('base64'));
  await page.addInitScript(names => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'JPEG', async *values() {
      for (let i = 0; i < names.length; i++) yield { kind: 'file', name: names[i], getFile: async () => {
        const b = atob(await window.__qdRead(i)), u = new Uint8Array(b.length);
        for (let k = 0; k < b.length; k++) u[k] = b.charCodeAt(k);
        return new File([u], names[i], { lastModified: 0 });
      } };
    } });
  }, names);
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  for (const n of names) {
    await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), n);
    await page.waitForFunction(n => {
      const u = document.getElementById('view-unsupported'), im = document.getElementById('view-image');
      const shown = el => el && getComputedStyle(el).display !== 'none';
      return (shown(u) && document.getElementById('unsupported-main').textContent) || (shown(im) && im.complete && im.naturalWidth > 0 && (!window.__last || im.src !== window.__last));
    }, n, { timeout: 120000 });
    await page.waitForTimeout(300);
    const r = await page.evaluate(() => {
      const u = document.getElementById('view-unsupported'), im = document.getElementById('view-image');
      if (getComputedStyle(u).display !== 'none') return { msg: document.getElementById('unsupported-main').textContent };
      window.__last = im.src;
      const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
      const g = c.getContext('2d'); g.drawImage(im, 0, 0);
      return { w: im.naturalWidth, h: im.naturalHeight, mid: Array.from(g.getImageData(c.width >> 1, c.height >> 1, 1, 1).data).slice(0, 3) };
    });
    const want = ref(n);
    const ok = !r.msg && (!want || (r.w === want.w && r.h === want.h && r.mid.every((v, i) => Math.abs(v - want.mid[i]) <= 1)));
    check(n + ' を表示', ok, JSON.stringify(r) + (want ? ' 答え ' + JSON.stringify(want) : ''));
    if (shots) await page.screenshot({ path: path.join(shots, n.replace(/\.\w+$/, '.png')) });
  }
} finally {
  await browser.close();
}
console.log(ng ? '失敗 ' + ng + ' 件' : 'すべて ok');
process.exit(ng ? 1 : 0);
