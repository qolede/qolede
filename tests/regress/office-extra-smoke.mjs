// Access・Visio・MS Project の煙試験 (0.3501〜): 見本のフォルダの中のファイルを 1 つずつ開き、表示領域に出た文字を確かめて画面を撮る。
//   node tests/regress/office-extra-smoke.mjs <Qolede0NNN.html> <見本のフォルダ> [画面を撮るフォルダ]
//   見本はリポジトリに入れない (例: mdb-reader の test/data)。見本のファイル名と、その画面に出るはずの文字は下の EXPECT に書く
//   (書いていないファイルは、ページのエラーが出ずに表示領域に文字か図 (ページの SVG の中身) が出ることだけを見る)。
//   WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const [html, dir, shots] = process.argv.slice(2);
if (!html || !dir) { console.error('usage: node tests/regress/office-extra-smoke.mjs <html> <見本のフォルダ> [画面のフォルダ]'); process.exit(1); }
const EXPECT = {
  'test.mdb': /種類[\s\S]*テーブル\s+Table1\s+2\s+9/,
  'test.accdb': /種類[\s\S]*テーブル\s+Table1\s+2\s+9/,
  'ASampleDatabase.accdb': /テーブル\s+Asset Items\s+65/,
  'office-agile-4.2.accdb': /パスワードで保護/,
};
// 中身の無いページだけの試験用の図面 (libvisio の試験の物)。白いページが出れば良い
const BLANK = new Set(['recursion-cycle.vsdx', 'tab-short-prefix.vsdx']);
const names = fs.readdirSync(dir).filter(n => fs.statSync(path.join(dir, n)).isFile() && /\.(mdb|accdb|mde|accde|vsd|vsdx|vsdm|vdx|vss|vssx|vst|vstx|mpp|mpt|xml)$/i.test(n));
const data = Object.fromEntries(names.map(n => [n, fs.readFileSync(path.join(dir, n)).toString('base64')]));
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.exposeFunction('__qdRead', n => data[n]);
  await page.addInitScript(ns => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: '工事', async *values() {
      for (const n of ns) yield { kind: 'file', name: n, getFile: async () => {
        const b = atob(await window.__qdRead(n)), u = new Uint8Array(b.length);
        for (let k = 0; k < b.length; k++) u[k] = b.charCodeAt(k);
        return new File([u], n, { lastModified: 0 });
      } };
    } });
  }, names);
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  for (const n of names) {
    await page.evaluate(x => window.EDelivViewer.jumpToFileName(x), n);
    const re = EXPECT[n] || /\S/;
    const ok = await page.waitForFunction(([r, any, blank]) => {
      const els = ['view-office', 'view-unsupported'].map(id => document.getElementById(id)).filter(e => e && e.offsetParent);
      if (any && els.some(e => e.querySelector(blank ? '.ofd-page svg' : '.ofd-page svg > *'))) return true;
      return new RegExp(r).test(els.map(e => e.innerText).join('\n'));
    }, [re.source, !EXPECT[n], BLANK.has(n)], { timeout: 20000 }).then(() => true, () => false);
    const shown = await page.evaluate(() => ['view-office', 'view-unsupported'].map(id => document.getElementById(id)).filter(e => e && e.offsetParent).map(e => e.innerText).join(' ').replace(/\s+/g, ' ').slice(0, 160));
    check(n, ok, shown);
    if (shots) await page.screenshot({ path: path.join(shots, n.replace(/[^\w.-]/g, '_') + '.png') });
  }
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて ok');
process.exit(errors.length ? 1 : 0);
