// 【追加 0.7551】合言葉つきの OpenDocument の煙試験: 開くと合言葉を聞き、違う合言葉では聞き直し、正しい合言葉で本文が出るか。
//   node tests/regress/odf-crypt-smoke.mjs <Qolede0NNN.html か dist/index.html> <合言葉つきの .odt/.ods のあるフォルダ> <合言葉> [画面を撮るフォルダ]
//   見本は tests/fixtures/odf-crypt-make.py で作れる (合言葉 abc123)。
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], dir = process.argv[3], pw = process.argv[4], shots = process.argv[5];
const names = fs.readdirSync(dir).filter(n => /\.(odt|ods|odp)$/i.test(n));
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
  const shot = async n => { if (shots) await page.screenshot({ path: path.join(shots, n + '.png') }); };
  const answer = async (text) => {
    const dlg = page.locator('dialog.qd-pw-dialog');
    await dlg.waitFor({ timeout: 30000 });
    await dlg.locator('input').fill(text);
    await dlg.locator('button', { hasText: '開く' }).click();
  };
  await step('フォルダを開く', async () => { await page.locator('#folder-btn').first().click({ timeout: 3000 }); await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 }); });
  for (const n of names) {
    await step('合言葉を聞く・違えば聞き直す・正しければ本文 ' + n, async () => {
      await page.evaluate(n => { window.EDelivViewer.jumpToFileName(n); }, n);
      await answer('wrong-' + pw);
      await shot(n.replace(/\W/g, '_') + '-ask');
      await answer(pw);
      await page.waitForFunction(() => {
        const el = document.getElementById('view-office');
        const t = el ? el.textContent || '' : '';
        return el && !document.querySelector('dialog.qd-pw-dialog') && !/読み込んでいます|描いています/.test(t) && (/合言葉つきの文書です|数量/.test(t) || el.querySelector('canvas, svg, img'));
      }, null, { timeout: 120000 });
      if (await page.evaluate(() => /保護 \(暗号化\)|開けません|読めません/.test(document.getElementById('view-office').textContent || ''))) throw new Error('知らせが出た: ' + await page.evaluate(() => document.getElementById('view-office').textContent.replace(/\s+/g, ' ').slice(0, 200)));
      const t = await page.evaluate(() => (document.getElementById('view-office').textContent || '').replace(/\s+/g, ' ').slice(0, 80));
      console.log('   ', t);
      await shot(n.replace(/\W/g, '_') + '-open');
    });
  }
  if (names.length) await step('やめると合言葉が要ると出る ' + names[0], async () => {
    await page.evaluate(n => { window.EDelivViewer.jumpToFileName(n); }, names[names.length > 1 ? 1 : 0]);
    await page.evaluate(n => { window.EDelivViewer.jumpToFileName(n); }, names[0]);
    const dlg = page.locator('dialog.qd-pw-dialog');
    // 一度開けた文書は合言葉を覚えているので聞かれないこともある
    const asked = await dlg.waitFor({ timeout: 5000 }).then(() => true, () => false);
    if (asked) {
      await dlg.locator('button', { hasText: 'やめる' }).click();
      await page.waitForFunction(() => /保護 \(暗号化\)/.test(document.getElementById('view-office').textContent || ''), null, { timeout: 30000 });
    }
    console.log('    聞かれた: ' + asked);
  });
} finally {
  await browser.close();
}
for (const e of errors) console.log('  ', e);
console.log(ng || errors.length ? 'NG' : 'ok');
process.exit(ng || errors.length ? 1 : 0);
