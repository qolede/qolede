// 【追加 0.8512】パスワードで暗号化された .doc・.xls・.ppt の煙試験: 開くとパスワードを聞く画面が出て、違うと聞き直し、
// 合うと中身が出るか。「やめる」では断りの文が出るか。
//   node tests/regress/office-password-smoke.mjs <Qolede0NNN.html か dist/index.html> <tests/fixtures/poi-crypt> [画面を撮るフォルダ]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], dir = process.argv[3], shots = process.argv[4];
const PW = { 'password_tika_binaryrc4.doc': 'tika', 'password_password_cryptoapi.doc': 'password', 'password.xls': 'password', 'xor-encryption-abc.xls': 'abc', 'Password_Protected-hello.ppt': 'hello', 'cryptoapi-proc2356.ppt': 'crypto' };
const names = fs.readdirSync(dir).filter(n => n in PW).sort();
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
  const dlg = page.locator('dialog.qd-pw-dialog');
  const shown = () => page.waitForFunction(() => {
    const u = document.getElementById('view-unsupported');
    if (u && u.offsetParent && document.getElementById('unsupported-main')?.textContent) return true;
    const i = document.querySelector('.oc-ppt-slide img');
    if (i && i.complete && i.naturalWidth > 0) return true;
    return !!document.querySelector('#view-office .ofd-page, #view-office.oc-sheet table, #view-office.oc-sheet canvas');
  }, null, { timeout: 60000 });
  await step('フォルダを開く', async () => { await page.locator('#folder-btn').first().click({ timeout: 3000 }); await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 }); });
  for (const n of names) {
    await step('違うパスワードで聞き直し、合うパスワードで開く ' + n, async () => {
      await page.evaluate(n => { window.EDelivViewer.jumpToFileName(n); }, n);
      await dlg.waitFor({ timeout: 60000 });
      await dlg.locator('input').fill('wrong-pw');
      await dlg.locator('button[value=ok]').click();
      await page.waitForFunction(() => /合言葉が違います/.test(document.querySelector('dialog.qd-pw-dialog')?.textContent || ''), null, { timeout: 30000 });
      await dlg.locator('input').fill(PW[n]);
      await dlg.locator('button[value=ok]').click();
      await shown();
      const r = await page.evaluate(() => ({ fail: (document.getElementById('view-unsupported')?.offsetParent && document.getElementById('unsupported-main')?.textContent) || '', text: (document.getElementById('view-office')?.innerText || '').slice(0, 60).replace(/\s+/g, ' ') }));
      console.log('   ', JSON.stringify(r));
      if (r.fail) throw new Error(r.fail);
      if (shots) { await page.waitForTimeout(500); await page.screenshot({ path: path.join(shots, n.replace(/\W/g, '_') + '.png') }); }
    });
  }
  await step('「やめる」で断りの文を出す', async () => {
    await page.evaluate(n => { window.EDelivViewer.jumpToFileName(n); }, names[names.length - 1]);
    await page.waitForTimeout(500);
    await page.evaluate(n => { window.EDelivViewer.jumpToFileName(n); }, names[0]);
    await dlg.waitFor({ timeout: 60000 });
    await dlg.locator('button[value=skip]').click();
    await page.waitForFunction(() => /パスワード/.test(document.getElementById('unsupported-main')?.textContent || ''), null, { timeout: 30000 });
  });
} finally { await browser.close(); }
for (const e of errors) console.log('  ' + e);
console.log(ng ? 'NG ' + ng + ' 件' : 'すべて ok');
process.exitCode = ng ? 1 : 0;
