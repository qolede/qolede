// 【追加 0.1426】E57 の写真 (images2D) の煙試験: 組み立てた HTML で E57 を開き、「写真 1」を押すと JPEG が出て、大きさが合うことを確かめる。
//   node tests/regress/e57-photo-smoke.mjs <Qolede0NNN.html> [画面を撮るフォルダ]
// 見本の E57 はここで作る (点 200 点と 64 × 48 の JPEG 1 枚)。ブラウザは Edge。QD_BROWSER に実行ファイルを指すと、それを使う。
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQAAAAAAAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAAwAEADASIAAhEBAxEB/8QAFgABAQEAAAAAAAAAAAAAAAAAAAMG/8QAFRABAQAAAAAAAAAAAAAAAAAAABL/xAAXAQEBAQEAAAAAAAAAAAAAAAAABgQH/8QAFhEBAQEAAAAAAAAAAAAAAAAAABRh/9oADAMBAAIRAxEAPwDJ2WhZbFHjqdS9loWWR4VL2WhZZHhUvZaFlkeFSNloWWr48S9S9loWWR4VL2WhZZHhUvZaFlkeFSNlo2Wro0tUtZaNlkZUtZaNlkZUtZaNlkZU/9k=', 'base64');
const PAGE = 1024, PAY = 1020;
const phys = l => Math.floor(l / PAY) * PAGE + (l % PAY);
function buildE57(n, image) {
  const vals = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) { vals[i * 3] = i % 20; vals[i * 3 + 1] = Math.floor(i / 20); vals[i * 3 + 2] = Math.sin(i / 7); }
  const streams = [0, 1, 2].map(c => { const a = new Float64Array(n); for (let i = 0; i < n; i++) a[i] = vals[i * 3 + c]; return new Uint8Array(a.buffer); });
  // 1 つの組に 3 本 (64 KB を超えないよう点は少なく)
  let plen = 6 + 6 + streams.reduce((a, s) => a + s.length, 0); plen += (4 - plen % 4) % 4;
  const pk = new Uint8Array(plen), pv = new DataView(pk.buffer);
  pk[0] = 1; pv.setUint16(2, plen - 1, true); pv.setUint16(4, 3, true);
  let at = 12; streams.forEach((s, i) => { pv.setUint16(6 + 2 * i, s.length, true); pk.set(s, at); at += s.length; });
  const head = 48, data = head + 32, blob = data + pk.length, xmlAt = blob + 16 + image.length;
  const xml = new TextEncoder().encode('<?xml version="1.0" encoding="UTF-8"?><e57Root type="Structure" xmlns="http://www.astm.org/COMMIT/E57/2010-e57-v1.0">' +
    '<data3D type="Vector"><vectorChild type="Structure"><points type="CompressedVector" fileOffset="' + phys(head) + '" recordCount="' + n + '"><prototype type="Structure">' +
    '<cartesianX type="Float"/><cartesianY type="Float"/><cartesianZ type="Float"/></prototype></points></vectorChild></data3D>' +
    '<images2D type="Vector"><vectorChild type="Structure"><name type="String">camera-1</name><pinholeRepresentation type="Structure"><jpegImage type="Blob" fileOffset="' + phys(blob) + '" length="' + image.length + '"/>' +
    '<imageWidth type="Integer">64</imageWidth><imageHeight type="Integer">48</imageHeight></pinholeRepresentation></vectorChild></images2D></e57Root>');
  const total = xmlAt + xml.length, L = new Uint8Array(total), dv = new DataView(L.buffer);
  L.set(new TextEncoder().encode('ASTM-E57')); dv.setUint32(8, 1, true);
  const physLen = Math.ceil(total / PAY) * PAGE;
  dv.setBigUint64(16, BigInt(physLen), true); dv.setBigUint64(24, BigInt(phys(xmlAt)), true); dv.setBigUint64(32, BigInt(xml.length), true); dv.setBigUint64(40, BigInt(PAGE), true);
  L[head] = 1; dv.setBigUint64(head + 8, BigInt(32 + pk.length), true); dv.setBigUint64(head + 16, BigInt(phys(data)), true);
  L.set(pk, data); dv.setBigUint64(blob + 8, BigInt(16 + image.length), true); L.set(image, blob + 16); L.set(xml, xmlAt);
  const out = new Uint8Array(physLen);
  for (let p = 0; p * PAY < total; p++) out.set(L.subarray(p * PAY, Math.min(total, (p + 1) * PAY)), p * PAGE);
  return Buffer.from(out);
}

const html = process.argv[2], shots = process.argv[3];
const names = ['scan.e57'], data = [buildE57(200, JPEG).toString('base64')];
if (shots) fs.mkdirSync(shots, { recursive: true });
const exe = process.env.QD_BROWSER || process.env.QD_CHROMIUM;
const browser = await chromium.launch({ ...(exe ? { executablePath: exe } : { channel: 'msedge' }), headless: true, args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  page.on('console', m => { if (m.type() === 'error' && !/blob:/.test(m.text())) check('コンソールのエラー', false, m.text().slice(0, 200)); });
  await page.exposeFunction('__qdRead', i => data[i]);
  await page.addInitScript(names => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'E57', async *values() {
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
  await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), names[0]);
  await page.waitForFunction(() => { const i = document.querySelector('.pv-info'); return i && /E57/.test(i.textContent); }, null, { timeout: 60000 });
  const info = await page.locator('.pv-info').innerText();
  check('写真の知らせ', /写真 1 枚/.test(info), info.split('\n').join(' / '));
  const btn = page.locator('.pv-tools button', { hasText: '写真 1' });
  check('「写真 1」のボタン', await btn.isVisible());
  await btn.click();
  await page.waitForFunction(() => { const im = document.querySelector('.pv-photo-img'); return im && im.complete && im.naturalWidth > 0; }, null, { timeout: 15000 });
  const wh = await page.evaluate(() => { const im = document.querySelector('.pv-photo-img'); return [im.naturalWidth, im.naturalHeight]; });
  check('JPEG の大きさ 64 × 48', wh[0] === 64 && wh[1] === 48, wh.join(' × '));
  if (shots) await page.screenshot({ path: path.join(shots, 'e57-photo.png') });
} finally {
  await browser.close();
}
if (errors.length) { console.log('失敗 ' + errors.length + ' 件'); process.exit(1); }
console.log('すべて ok');
