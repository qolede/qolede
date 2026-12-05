// DWF の中の画像の煙試験 (0.1091): 手で組み立てた W2D (RGB の画像 1 枚と Group 4 の白黒の画像 1 枚) をフォルダから開き、
// 画像が枠 (青) の代わりに描かれること (RGB は赤、白黒は点の部分だけが地と違う色) を、画面の画素で確かめる。
//   node tests/regress/dwf-image-smoke.mjs <Qolede0NNN.html か dist/Qolede.html> [画面を撮るファイル]
//   WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)。見本は作るのでファイルは要らない
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], shotFile = process.argv[3];
const le = (n, k) => { const a = []; for (let i = 0; i < k; i++) a.push((n >>> (8 * i)) & 255); return a; };
const ext = (op, body) => [0x7b, ...le(body.length + 3, 4), ...le(op, 2), ...body, 0x7d];
// G4 (水平モードだけ): 16×16、各行 白 4・黒 4・白 4・黒 4
const WT = { 4: '1011' }, BT = { 4: '011' };
let bits = '';
for (let y = 0; y < 16; y++) bits += ('001' + WT[4] + BT[4]).repeat(2);
const g4 = Array.from({ length: Math.ceil(bits.length / 8) }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8).padEnd(8, '0'), 2));
// 画像: RGB 2×2 (赤) を (0,0)〜(1000,1000)、G4 16×16 を (2000,0)〜(3000,1000)。目印の線を (0,-500)〜(3000,-500) に
const rgb = ext(6, [...le(2, 2), ...le(2, 2), ...le(0, 4), ...le(0, 4), ...le(1000, 4), ...le(1000, 4), ...le(1, 4), ...le(12, 4), ...Array(4).fill([255, 0, 0]).flat()]);
const gimg = ext(9, [...le(16, 2), ...le(16, 2), ...le(2000, 4), ...le(0, 4), ...le(1000, 4), ...le(1000, 4), ...le(2, 4), ...le(g4.length, 4), ...g4]);
const line = [0x4f, ...le(0, 4), ...le(-500, 4), 0x6c, ...le(0, 4), ...le(0, 4), ...le(3000, 4), ...le(0, 4)];
const w2d = Uint8Array.from([...Buffer.from('(W2D V06.00)'), ...rgb, 0x4f, ...le(0, 4), ...le(0, 4), ...gimg, ...line, ...Buffer.from('(EndOfDWF)')]);
const data = { 'image.w2d': Buffer.from(w2d).toString('base64') };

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
  await page.evaluate(() => window.EDelivViewer.jumpToFileName('image.w2d'));
  await page.waitForFunction(() => { const r = window.currentCadRenderer; return r && r.doc && r.rasterImgs && r.rasterImgs.size === 2; }, null, { timeout: 30000 });
  await page.waitForTimeout(500);
  const px = await page.evaluate(() => {
    const r = window.currentCadRenderer, g = r.canvas.getContext('2d'), k = r.canvas.width / r.canvas.getBoundingClientRect().width;
    const at = (x, y) => { const s = r.toScreen(x, y); return Array.from(g.getImageData(Math.round(s[0] * k), Math.round(s[1] * k), 1, 1).data); };
    // RGB の真ん中、白黒の黒の列 (x = 4.5/16) と白の列 (x = 0.5/16)、何も無い所
    return { red: at(500, 500), ink: at(2000 + 1000 * 4.5 / 16, 500), gap: at(2000 + 1000 * 0.5 / 16, 500), bg: at(1500, 500), n: r.doc._sxfRasters.length };
  });
  check('画像 2 枚を持つ', px.n === 2);
  check('RGB の画像が赤く描かれる', px.red[0] > 200 && px.red[1] < 60 && px.red[2] < 60, JSON.stringify(px.red));
  check('白黒の画像の点が地と違う色', JSON.stringify(px.ink) !== JSON.stringify(px.bg), JSON.stringify(px.ink) + ' / 地 ' + JSON.stringify(px.bg));
  check('白黒の画像の地は透ける', JSON.stringify(px.gap) === JSON.stringify(px.bg), JSON.stringify(px.gap));
  if (shotFile) await page.screenshot({ path: shotFile });
} finally {
  await browser.close();
}
if (errors.length) { console.log('NG ' + errors.length + ' 件'); process.exit(1); }
console.log('すべて ok');
