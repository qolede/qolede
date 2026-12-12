// 【追加 0.3051】検査用の書類を抜き出す の煙試験: 小さな成果品を開き、検査の印を付けて一覧の「ZIP に抜き出す」、
// 本文で探して「当たったファイルを ZIP に」を押し、保存された ZIP の中身 (フォルダの形・CSV・説明・中身のバイト) を確かめる。
//   node tests/regress/extract-smoke.mjs <Qolede0NNN.html か dist/index.html>
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2];
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };

const INDEX = '<?xml version="1.0" encoding="UTF-8"?>\n<constdata DTD_version="05"><基礎情報><打合せ簿フォルダ名>MEET</打合せ簿フォルダ名><その他フォルダ名>OTHRS</その他フォルダ名></基礎情報>' +
  '<工事件名等><発注年度>2026</発注年度><工事名称>抜き出しの試験工事</工事名称></工事件名等></constdata>';
const files = {
  'INDEX_C.XML': INDEX,
  'OTHRS/ORG001/報告書.TXT': '出来形の報告。基準高を確かめた。\n',
  'OTHRS/ORG001/計算書.TXT': '数量の計算。基準高 12.30 m。\n',
  'OTHRS/ORG002/メモ.TXT': '関係のない文書\n',
};
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP', acceptDownloads: true });
await ctx.route(/^https?:/, r => r.abort());
const page = await ctx.newPage();
page.on('pageerror', e => check('ページのエラー', false, e.message));
await page.addInitScript(fs0 => {
  const dir = (name, prefix) => ({ kind: 'directory', name, async *values() {
    const here = new Set();
    for (const n of Object.keys(fs0)) {
      if (!n.startsWith(prefix)) continue;
      const rest = n.slice(prefix.length), i = rest.indexOf('/');
      if (i < 0) yield { kind: 'file', name: rest, getFile: async () => new File([fs0[n]], rest, { lastModified: new Date(2026, 3, 1, 9, 0, 0).getTime() }) };
      else { const d = rest.slice(0, i); if (!here.has(d)) { here.add(d); yield dir(d, prefix + d + '/'); } }
    }
  } });
  window.showDirectoryPicker = async () => dir('R3051', '');
  // 保存の名前を残す (file: で開いた頁のダウンロードは、Chromium が名前を「download」にするため)
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { if (this.download) window.__dlName = this.download; return click.call(this); };
}, files);
await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
await page.locator('#folder-btn').first().click({ timeout: 3000 });
await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
await page.waitForTimeout(1200);

// ZIP を読む (中央の一覧から、格納の中身を取り出す)
const readZip = (buf) => {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let e = buf.length - 22; while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  const n = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true);
  const out = {};
  for (let k = 0; k < n; k++) {
    const flags = dv.getUint16(p + 8, true), method = dv.getUint16(p + 10, true), size = dv.getUint32(p + 24, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lho = dv.getUint32(p + 42, true);
    const name = buf.subarray(p + 46, p + 46 + nl).toString('utf8');
    const lnl = dv.getUint16(lho + 26, true), lxl = dv.getUint16(lho + 28, true);
    out[name] = { flags, method, data: buf.subarray(lho + 30 + lnl + lxl, lho + 30 + lnl + lxl + size) };
    p += 46 + nl + xl + cl;
  }
  return out;
};
const saveOf = async (click) => {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), click()]);
  const p = await dl.path();
  if (process.env.QD_KEEP) fs.copyFileSync(p, process.env.QD_KEEP);
  return { name: await page.evaluate(() => window.__dlName), zip: readZip(fs.readFileSync(p)) };
};

try {
  // ---- 検査の印 ----
  const mark = async (name, state) => {
    await page.locator('#sidebar').getByText(name).first().click();
    await page.waitForTimeout(500);
    if (!(await page.evaluate(() => !document.getElementById('inspect-pop').hidden))) await page.click('#tb-inspect');
    await page.click('.ip-state[data-state="' + state + '"]');
    await page.waitForTimeout(200);
  };
  await page.locator('#sidebar').getByText('ORG001').first().click();   // 閉じたフォルダを開く
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(400);
  await mark('報告書.TXT', 'issue');
  await mark('計算書.TXT', 'done');
  await page.click('#ip-list');
  await page.waitForTimeout(300);
  check('「ZIP に抜き出す」が押せる', await page.evaluate(() => !document.getElementById('inspect-zip').disabled));
  let r = await saveOf(() => page.click('#inspect-zip'));
  const names = Object.keys(r.zip).sort();
  check('ZIP の名前', r.name === '検査用_R3051.zip', r.name);
  check('フォルダの形のまま 2 ファイルと説明・CSV', JSON.stringify(names) === JSON.stringify(['R3051/OTHRS/ORG001/報告書.TXT', 'R3051/OTHRS/ORG001/計算書.TXT', '抜き出しについて.txt', '検査の印.csv'].sort()), names.join(' | '));
  check('中身はそのまま・格納・UTF-8 の印', r.zip['R3051/OTHRS/ORG001/報告書.TXT'].data.toString('utf8') === files['OTHRS/ORG001/報告書.TXT'] && Object.values(r.zip).every(x => x.method === 0 && (x.flags & 0x800)));
  const csv = r.zip['検査の印.csv'].data.toString('utf8');
  check('印の CSV', csv.charCodeAt(0) === 0xFEFF && /"R3051\/OTHRS\/ORG001\/報告書.TXT","指摘あり"/.test(csv) && /"計算書.TXT"|計算書.TXT","検査済"/.test(csv), csv.slice(0, 200));
  const readme = r.zip['抜き出しについて.txt'].data.toString('utf8');
  check('説明 (工事名・件数)', /抜き出しの試験工事/.test(readme) && /ファイルの数: 2/.test(readme), readme.slice(0, 200));
  // 指摘ありだけ
  await page.click('#inspect-issueonly');
  r = await saveOf(() => page.click('#inspect-zip'));
  check('指摘ありだけ', r.name === '検査用_指摘あり_R3051.zip' && Object.keys(r.zip).filter(n => n.startsWith('R3051/')).join() === 'R3051/OTHRS/ORG001/報告書.TXT', r.name + ' ' + Object.keys(r.zip).join(' | '));
  await page.click('#inspect-close');
  await page.waitForTimeout(200);

  // ---- 本文で探す ----
  await page.evaluate(() => document.getElementById('tb-fts').click());
  await page.waitForTimeout(200);
  check('探す前は ZIP のボタンを出さない', await page.evaluate(() => document.getElementById('fts-zip').hidden));
  await page.fill('#fts-q', '基準高');
  await page.click('#fts-go');
  await page.waitForFunction(() => !document.getElementById('fts-zip').hidden, null, { timeout: 20000 });
  check('ボタンの数', /当たった 2 ファイルを ZIP に/.test(await page.textContent('#fts-zip')));
  r = await saveOf(() => page.click('#fts-zip'));
  const n2 = Object.keys(r.zip).sort();
  check('当たったファイルだけ', r.name === '検査用_本文で探した結果_R3051.zip' && JSON.stringify(n2) === JSON.stringify(['R3051/OTHRS/ORG001/報告書.TXT', 'R3051/OTHRS/ORG001/計算書.TXT', '抜き出しについて.txt', '本文で探した結果.csv'].sort()), r.name + ' ' + n2.join(' | '));
  const c2 = r.zip['本文で探した結果.csv'].data.toString('utf8');
  check('結果の CSV', /"探した文字","基準高"/.test(c2) && /【基準高】/.test(c2), c2.slice(0, 300));
  await page.fill('#fts-q', 'みつからない言葉');
  await page.click('#fts-go');
  await page.waitForTimeout(1500);
  check('見つからなければボタンを隠す', await page.evaluate(() => document.getElementById('fts-zip').hidden));
} catch (e) { check('途中で止まった', false, String(e && e.stack || e)); }
await browser.close();
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて ok');
process.exit(errors.length ? 1 : 0);
