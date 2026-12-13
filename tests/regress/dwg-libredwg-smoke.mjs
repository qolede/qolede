// DWG の煙試験 (0.1211〜0.1215、LibreDWG との突き合わせ): フォルダの DWG を開き、ページのエラー無しで図形を描くこと、
// R2004 からは属性の欄に「最終保存者」「作成日時」などのファイルの情報が出ることを確かめる。
//   node tests/regress/dwg-libredwg-smoke.mjs <Qolede0NNN.html か dist/index.html> <DWG のあるフォルダ> [画面を撮るフォルダ]
//   WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)
//   見本は LibreDWG の test/test-data の DWG (リポジトリには入れない)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], dir = process.argv[3], shots = process.argv[4];
const names = fs.readdirSync(dir).filter(n => fs.statSync(path.join(dir, n)).isFile());
const data = Object.fromEntries(names.map(n => [n, fs.readFileSync(path.join(dir, n)).toString('base64')]));
const cads = names.filter(n => /\.dwg$/i.test(n));   // 【変更 0.4581】DWG だけ (ファイルの情報は DWG だけに出す。0.4561 までは DXF も数え、DXF のあるフォルダーで「R2000 は作成日時」が NG になった)
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
const shot = async (page, n) => { if (shots) await page.screenshot({ path: path.join(shots, n) }); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.exposeFunction('__qdRead', n => data[n]);
  await page.addInitScript(ns => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'DWG', async *values() {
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
  const open = async n => {
    await page.evaluate(x => window.EDelivViewer.jumpToFileName(x), n);
    await page.waitForFunction(x => { const r = window.currentCadRenderer; return r && r.doc && r.fileData && r.fileData.name === x; }, n, { timeout: 30000 });
    await page.waitForTimeout(800);
  };
  let i = 0;
  for (const n of cads) {
    await open(n);
    const info = await page.evaluate(() => { const r = window.currentCadRenderer; return { ents: r.doc.entities().length, rows: (r.sxfRows || '').replace(/<[^>]+>/g, ' '), ver: r.doc._dwgInfo ? 1 : 0 }; });
    check(n + ': 図形を描く', info.ents > 0, String(info.ents));
    const head = data[n] ? Buffer.from(data[n], 'base64').subarray(0, 6).toString('latin1') : '';
    if (head >= 'AC1018') check(n + ': 属性の欄にファイルの情報', /最終保存者/.test(info.rows) && /作成日時/.test(info.rows), info.rows.slice(0, 200));
    else check(n + ': R2000 は作成日時 (ヘッダー)', /作成日時/.test(info.rows), info.rows.slice(0, 200));
    await shot(page, 'dwg-' + (++i) + '.png');
  }
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて通りました');
process.exit(errors.length ? 1 : 0);
