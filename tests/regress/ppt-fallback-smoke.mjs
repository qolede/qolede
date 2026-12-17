// 【追加 0.8511】.ppt の予備の読み取りの煙試験: フォルダの .ppt を順に開き、スライドの画像が描け、ステータスバーに
// 「予備の読み取り」と部品の名前が出るか。
//   node tests/regress/ppt-fallback-smoke.mjs <Qolede0NNN.html か dist/index.html> <.ppt のあるフォルダ> [画面を撮るフォルダ]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], dir = process.argv[3], shots = process.argv[4];
const names = fs.readdirSync(dir).filter(n => /\.(ppt|pps|pot)$/i.test(n)).sort();
const data = names.map(n => fs.readFileSync(path.join(dir, n)).toString('base64'));
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch({ ...(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER } : { channel: 'msedge' }), headless: true });
const errors = [];
let ng = 0;
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text().slice(0, 200)); });
  await page.exposeFunction('__qdRead', i => data[i]);
  await page.addInitScript((names) => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'PC', async *values() {
      for (let i = 0; i < names.length; i++) yield { kind: 'file', name: names[i], getFile: async () => {
        const b = atob(await window.__qdRead(i)), u = new Uint8Array(b.length);
        for (let k = 0; k < b.length; k++) u[k] = b.charCodeAt(k);
        return new File([u], names[i], { lastModified: 0 });
      } };
    } });
  }, names);
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  const step = async (label, fn) => {
    const before = errors.length;
    try { await fn(); } catch (e) { errors.push(label + ': ' + String(e.message).split('\n')[0]); }
    await page.waitForTimeout(300);
    const bad = errors.length > before;
    if (bad) ng++;
    console.log((bad ? 'NG ' : 'ok ') + label);
  };
  await step('フォルダを開く', async () => { await page.locator('#folder-btn').first().click({ timeout: 3000 }); await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 }); });
  for (const n of names) {
    await step('開いて 1 枚目のスライドを描く ' + n, async () => {
      await page.evaluate(n => { window.EDelivViewer.jumpToFileName(n); }, n);
      await page.waitForFunction(() => {
        const i = document.querySelector('.oc-ppt-slide img');
        const u = document.getElementById('view-unsupported');
        return (i && i.complete && i.naturalWidth > 0) || document.querySelector('.oc-ppt-slide .oc-ppt-fail, .oc-lib canvas') || (u && u.offsetParent && document.getElementById('unsupported-main')?.textContent);
      }, null, { timeout: 60000 });
      const r = await page.evaluate(() => ({
        slides: document.querySelectorAll('.oc-ppt-slide').length,
        img: !!document.querySelector('.oc-ppt-slide img')?.naturalWidth,
        fail: (document.getElementById('view-unsupported')?.offsetParent && document.getElementById('unsupported-main')?.textContent) || '',
        route: [...document.querySelectorAll('.sb-route')].map(e => e.textContent + ' ' + (e.getAttribute('title') || '')).join(' / '),
      }));
      console.log('   ', JSON.stringify(r));
      if (shots) { await page.waitForTimeout(500); await page.screenshot({ path: path.join(shots, n.replace(/\W/g, '_') + '.png') }); }
    });
  }
} finally { await browser.close(); }
for (const e of errors) console.log('  ' + e);
console.log(ng ? 'NG ' + ng + ' 件' : 'すべて ok');
process.exitCode = ng ? 1 : 0;
