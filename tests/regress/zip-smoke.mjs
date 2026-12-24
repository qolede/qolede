// 納品 ZIP の煙試験 (0.537): 納品物らしい ZIP を作り、起動画面の「ZIP を開く」と、ZIP の落とし込みで開けること・
// 中身がツリーに出ること・Shift_JIS の名前・暗号化と危ないパスを飛ばすことを確かめる。見本のファイルは要らない。
//   node tests/regress/zip-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { SJIS_NAME, buildZip } from '../fixtures/zip-make.mjs';

const html = process.argv[2], shots = process.argv[3];
if (shots) fs.mkdirSync(shots, { recursive: true });
const B = s => Buffer.from(s, 'utf8');
const index = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE constdata SYSTEM "INDE_C09.DTD">\n<constdata DTD_version="09"><基礎情報><適用要領基準>土木202602-01</適用要領基準></基礎情報><工事件名>試験工事</工事件名></constdata>`;
const zip = buildZip([
  { name: 'PRODUCT/', data: Buffer.alloc(0), method: 0 },
  { name: 'PRODUCT/INDEX_C.XML', data: B(index) },
  { name: 'PRODUCT/OTHRS/ORG001/memo.txt', data: B('打合せ記録\n試験です。') },
  { name: SJIS_NAME, data: B('写真の説明'), utf8: false },
  { name: 'PRODUCT/secret.txt', data: B('x'), encrypted: true },
  { name: '../evil.txt', data: B('x') },
  { name: 'chkres.txt', data: B('チェック結果'), method: 0 }
]);
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
const open = async (how) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.addInitScript(() => { delete window.showOpenFilePicker; });   // ファイルを選ぶ画面は <input> の方で試す
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  if (how === 'button') {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#zip-btn').click()]);
    // 【変更 0.12093】ファイルのパスではなく中身を渡す。UTF-8 でないロケールの Linux では、日本語の名前のパスを渡すと選んだことにならず、合言葉の窓を待って時間切れになった
    await chooser.setFiles({ name: '納品物_試験.zip', mimeType: 'application/zip', buffer: zip });
  } else {
    await page.evaluate(async (b64) => {
      const bin = atob(b64), u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      const dt = new DataTransfer();
      dt.items.add(new File([u], '納品物_試験.zip', { type: 'application/zip' }));
      document.getElementById('start-screen').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, zip.toString('base64'));
  }
  // 【変更 0.5221】0.1118 から暗号化した中身があると合言葉を聞く画面が出る。「合言葉なしで続ける」を押す (0.5201 まではここで待ち続けて時間切れ)
  const skip = page.locator('dialog.qd-pw-dialog button[value="skip"]');
  await skip.waitFor({ timeout: 30000 });
  check(how + ': 合言葉を聞く', true);
  await skip.click();
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  await page.waitForTimeout(800);
  return { ctx, page };
};
try {
  for (const how of ['button', 'drop']) {
    const { ctx, page } = await open(how);
    const names = await page.evaluate(() => [(document.getElementById('file-tree') || document.body).textContent]);
    console.log('   ' + how, JSON.stringify(names));
    // 【変更 0.5221】管理ファイルの XML は既定でツリーに出さない (設定「管理ファイルもツリーと一覧に出す」) ので INDEX_C.XML は見ない
    check(how + ': ツリーに中身が出る', ['OTHRS', 'ORG001', 'PHOTO', 'chkres.txt'].every(n => names[0].includes(n)));
    check(how + ': 根の名前 (管理ファイルの工事件名か ZIP の名前)', /試験工事|納品物_試験/.test(names[0]));
    await page.evaluate(() => window.EDelivViewer.jumpToFileName('memo.txt'));
    await page.waitForTimeout(600);
    check(how + ': 深い階層のファイルも開ける', /打合せ記録/.test(await page.evaluate(() => document.getElementById('view-text').textContent)));
    check(how + ': 暗号化と危ないパスは出ない', !/secret|evil/.test(names[0]) && !/PRODUCT/.test(names[0]));
    await page.evaluate(() => window.EDelivViewer.jumpToFileName('写真.txt'));
    await page.waitForTimeout(700);
    const txt = await page.evaluate(() => document.getElementById('view-text').textContent);
    check(how + ': Shift_JIS の名前の中身が開ける', /写真の説明/.test(txt), txt.slice(0, 20));
    const toast = await page.evaluate(() => (document.getElementById('toast-container') || document.body).textContent.includes('暗号化'));
    check(how + ': 開いたあとに知らせる', toast);
    if (shots) await page.screenshot({ path: path.join(shots, 'zip-' + how + '.png') });
    await ctx.close();
  }
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて通りました');
process.exit(errors.length ? 1 : 0);
