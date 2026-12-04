// 読み込みの中止の煙試験 (0.960): ゆっくり読めるフォルダを開くと 3 秒後に「中止」が出て、押す (Esc でも) と起動画面に戻り、
// そのまま別のフォルダを開き直せること。
//   node tests/regress/cancel-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
//   WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], shots = process.argv[3];
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.addInitScript(() => {
    // window.__qdSlow が true の間は 1 件 30 ms かかる 2,000 件のフォルダ。false なら 2 件ですぐ終わる
    window.__qdSlow = true;
    window.__qdRead = 0;
    window.showDirectoryPicker = async () => {
      const slow = window.__qdSlow;
      return { kind: 'directory', name: slow ? '重い工事' : '軽い工事', async *values() {
        const n = slow ? 2000 : 2;
        for (let i = 0; i < n; i++) yield { kind: 'file', name: 'memo' + i + '.txt', getFile: async () => {
          if (slow) await new Promise(r => setTimeout(r, 30));
          window.__qdRead++;
          return new File(['メモ ' + i], 'memo' + i + '.txt', { lastModified: 0 });
        } };
      } };
    };
  });
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  const visible = () => page.evaluate(() => { const b = document.getElementById('load-cancel'); return !!b && !b.hidden && b.offsetParent !== null; });
  const startShown = () => page.evaluate(() => getComputedStyle(document.getElementById('start-screen')).display !== 'none');
  for (const how of ['ボタン', 'Esc']) {
    await page.evaluate(() => { window.__qdSlow = true; window.__qdRead = 0; });
    await page.locator('#folder-btn').first().click({ timeout: 3000 });
    await page.waitForTimeout(1500);
    check(how + ': 3 秒たつまでは「中止」を出さない', !(await visible()));
    await page.waitForFunction(() => { const b = document.getElementById('load-cancel'); return b && !b.hidden; }, null, { timeout: 5000 }).catch(() => {});
    check(how + ': 3 秒を超えると「中止」が出る', await visible());
    if (shots && how === 'ボタン') await page.screenshot({ path: path.join(shots, 'cancel-1.png') });
    if (how === 'ボタン') await page.click('#load-cancel'); else await page.keyboard.press('Escape');
    await page.waitForFunction(() => /読み込みを中止しました/.test(document.getElementById('loading-status').textContent), null, { timeout: 5000 }).catch(() => {});
    const st = await page.evaluate(() => ({ msg: document.getElementById('loading-status').textContent, btn: document.getElementById('folder-btn').disabled, read: window.__qdRead }));
    check(how + ': 止まって案内が出る', /読み込みを中止しました/.test(st.msg), st.msg);
    check(how + ': 途中で止まる (2,000 件を読み切らない)', st.read < 2000, String(st.read));
    check(how + ': フォルダのボタンが戻る', st.btn === false);
    check(how + ': 起動画面のまま', await startShown());
    check(how + ': 「中止」は隠れる', !(await visible()));
    await page.waitForTimeout(300);
    const after = await page.evaluate(() => window.__qdRead);
    check(how + ': 止めた後は読まない', after === st.read, st.read + ' → ' + after);
    if (shots && how === 'ボタン') await page.screenshot({ path: path.join(shots, 'cancel-2.png') });
  }
  // 選び直し
  await page.evaluate(() => { window.__qdSlow = false; });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 }).catch(() => {});
  check('止めた後に別のフォルダを開ける', !(await startShown()));
  check('開いた後は「中止」が無い', !(await visible()));
  if (shots) await page.screenshot({ path: path.join(shots, 'cancel-3.png') });
} catch (e) {
  check('例外', false, e && e.stack || String(e));
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'ok すべて');
process.exit(errors.length ? 1 : 0);
