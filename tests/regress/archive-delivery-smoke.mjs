// 【追加 0.4841】ZIP 以外の書庫に圧縮した成果品の煙試験: LZH・7z・tar.gz の成果品を作り、起動画面の「圧縮ファイルを開く」と
// ドラッグ＆ドロップで開けること・中身がツリーに出ること・包みの段 (成果品のフォルダ・PRODUCT) を外すこと・RAR は理由を出して断ることを確かめる。
// 【変更 0.4843】CD・DVD・BD のイメージ (UDF だけの .iso) も開くことを確かめる。
// 【変更 0.4842】RAR (古い WinRAR の Shift_JIS の名前で工事フォルダごと圧縮した形) も開くこと、壊れた RAR は理由を出すことを確かめる。
// 見本のファイルは要らない。本体が動き出してから押す (動き出す前の早押しは early-click-smoke が確かめる)。
//   node tests/regress/archive-delivery-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
//   ブラウザーは Edge (QD_BROWSER で実行ファイルを替えられる)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { buildLzh, buildTar } from '../fixtures/lzh-make.mjs';
import { buildRar4 } from '../fixtures/rar-make.mjs';   // 【追加 0.4842】
import { PY_UDFONLY } from '../fixtures/disc-images.mjs';   // 【追加 0.4843】UDF だけのイメージ (BD-R の形): PRODUCT/INDEX_C.XML・PRODUCT/写真/測点1.jpg

const html = process.argv[2], shots = process.argv[3];
if (shots) fs.mkdirSync(shots, { recursive: true });
const B = s => Buffer.from(s, 'utf8');
const ascii = s => Array.from(s, c => c.charCodeAt(0));
const index = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE constdata SYSTEM "INDE_C09.DTD">\n<constdata DTD_version="09"><基礎情報><適用要領基準>土木202602-01</適用要領基準></基礎情報><工事件名>書庫の試験工事</工事件名></constdata>`;
// LZH: 成果品のフォルダ (工事 = Shift_JIS) ごと圧縮したもの
const KOUJI = [0x8d, 0x48, 0x8e, 0x96];
const lzh = Buffer.from(buildLzh([
  { name: ascii('INDEX_C.XML'), dir: KOUJI, data: B(index), method: 'lh5', level: 2 },
  { name: ascii('memo.txt'), dir: KOUJI.concat(ascii('/OTHRS/ORG001')), data: B('打合せ記録\nLZH の試験です。'), method: 'lh5', level: 2 },
]));
// tar.gz: PRODUCT と chkres
const tgz = zlib.gzipSync(buildTar([
  { name: 'PRODUCT/INDEX_C.XML', data: B(index) },
  { name: 'PRODUCT/OTHRS/ORG001/memo.txt', data: B('打合せ記録\ntar.gz の試験です。') },
  { name: 'chkres.txt', data: B('チェック結果') },
]));
// 7z (py7zr で作ったもの): R7_A工事/PRODUCT/INDEX_C.XML・R7_A工事/PRODUCT/DRAWINGF/D1.P21・R7_A工事/chkres.pdf
const sevenz = Buffer.from('N3q8ryccAAQdjaU+AAEAAAAAAAAWAAAAAAAAAFc+RioBADtJU08tMTAzMDMtMjE7PD94bWwgdmVyc2lvbj0iMS4wIj8+PGNvbnN0ZGF0YS8+JVBERi0xLjQgZHVtbXkA4AGFALhdAACBMweuD9Hy+/1Au5RkHH7rYmP2uZeSKtl0Ulr2rEfYja3Dgp5QqWeBiL40aMmq5Q2uG3gdY653wa3YdrTDqLBB7107+IupgR3TU9NRYShUIZZ8/12XMuqdQxBRxih5R1YN5HXy75Nk2xhQWrxONy77XlM50BiXaSdzBIC2xNeFpDCQ1jFL23anK8QE3ZR3AcmfqVVBOGxjmDhksDR2m5Qi7yKC/2KiISpg4SfleTgHzNjsjbL9AAAAFwZAAQmAwAAHCwEAASEhARgMgYYAAA==', 'base64');
// RAR 4 (無圧縮): 工事\PRODUCT\… (名前は Shift_JIS、区切りは \)
const rar = Buffer.from(buildRar4([
  { name: KOUJI, dir: true },
  { name: KOUJI.concat(ascii('\\PRODUCT\\INDEX_C.XML')), data: B(index) },
  { name: KOUJI.concat(ascii('\\PRODUCT\\OTHRS\\ORG001\\memo.txt')), data: B('打合せ記録\nRAR の試験です。') },
  { name: KOUJI.concat(ascii('\\chkres.txt')), data: B('チェック結果') },
]));
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-arc-'));
const files = { lzh: ['成果品_試験.lzh', lzh], tgz: ['成果品_試験.tar.gz', tgz], '7z': ['R7_A工事.7z', sevenz] };
for (const [n, b] of Object.values(files)) fs.writeFileSync(path.join(tmpDir, n), b);

const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
const start = async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.addInitScript(() => { delete window.showOpenFilePicker; });   // ファイルを選ぶ画面は <input> の方で試す
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.EDelivViewer, null, { timeout: 60000 });
  await page.waitForTimeout(2500);   // 起動の後片付け (縮小画像の部品の読み込みなど) を待つ
  return { ctx, page };
};
const drop = (page, name, buf) => page.evaluate(async ([name, b64]) => {
  const bin = atob(b64), u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  const dt = new DataTransfer();
  dt.items.add(new File([u], name));
  document.getElementById('start-screen').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
}, [name, buf.toString('base64')]);
const opened = async page => {
  try { await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 }); }
  catch (e) { throw new Error('開けませんでした: ' + await page.evaluate(() => document.getElementById('loading-status').innerText), { cause: e }); }
  await page.waitForTimeout(800);
};
const tree = page => page.evaluate(() => (document.getElementById('file-tree') || document.body).textContent);
try {
  // LZH を「圧縮ファイルを開く」で
  {
    const { ctx, page } = await start();
    check('起動画面の案内', /ZIP・7z・LZH/.test(await page.evaluate(() => document.querySelector('.qd-zip-hint').textContent)));
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#zip-btn').click()]);
    await chooser.setFiles(path.join(tmpDir, files.lzh[0]));
    await opened(page);
    const t = await tree(page);
    console.log('   lzh', JSON.stringify(t));
    check('lzh: 根は書庫の名前 (か工事件名)、包みのフォルダ (工事) は外す', /成果品_試験|書庫の試験工事/.test(t) && /OTHRS/.test(t) && !/▼工事/.test(t));
    await page.evaluate(() => window.EDelivViewer.jumpToFileName('memo.txt'));
    await page.waitForTimeout(600);
    check('lzh: 中のファイルが開ける', /LZH の試験です/.test(await page.evaluate(() => document.getElementById('view-text').textContent)));
    if (shots) await page.screenshot({ path: path.join(shots, 'archive-lzh.png') });
    await ctx.close();
  }
  // tar.gz・7z をドラッグ＆ドロップで
  for (const k of ['tgz', '7z']) {
    const { ctx, page } = await start();
    await drop(page, files[k][0], files[k][1]);
    await opened(page);
    const t = await tree(page);
    console.log('   ' + k, JSON.stringify(t));
    check(k + ': PRODUCT の段を外す', !/PRODUCT/.test(t) && (k === '7z' ? /DRAWINGF/.test(t) && /chkres\.pdf/.test(t) : /OTHRS/.test(t) && /chkres\.txt/.test(t)));
    if (k === 'tgz') {
      check('tgz: 根は書庫の名前 (か工事件名)', /成果品_試験|書庫の試験工事/.test(t));
      await page.evaluate(() => window.EDelivViewer.jumpToFileName('memo.txt'));
      await page.waitForTimeout(600);
      check('tgz: 中のファイルが開ける', /tar\.gz の試験です/.test(await page.evaluate(() => document.getElementById('view-text').textContent)));
    }
    if (shots) await page.screenshot({ path: path.join(shots, 'archive-' + k + '.png') });
    await ctx.close();
  }
  // 【変更 0.4842】RAR も開く (工事と PRODUCT の 2 段を外す)
  {
    const { ctx, page } = await start();
    await drop(page, '成果品_試験.rar', rar);
    await opened(page);
    const t = await tree(page);
    console.log('   rar', JSON.stringify(t));
    check('rar: 工事・PRODUCT の段を外す', !/PRODUCT/.test(t) && !/▼工事/.test(t) && /OTHRS/.test(t) && /chkres\.txt/.test(t));
    await page.evaluate(() => window.EDelivViewer.jumpToFileName('memo.txt'));
    await page.waitForTimeout(600);
    check('rar: 中のファイルが開ける', /RAR の試験です/.test(await page.evaluate(() => document.getElementById('view-text').textContent)));
    if (shots) await page.screenshot({ path: path.join(shots, 'archive-rar.png') });
    await ctx.close();
  }
  // 【追加 0.4843】ディスクのイメージ (UDF だけ。PRODUCT の段を外す)
  {
    const { ctx, page } = await start();
    await drop(page, 'R7_BD.iso', zlib.gunzipSync(Buffer.from(PY_UDFONLY, 'base64')));
    await opened(page);
    const t = await tree(page);
    console.log('   iso', JSON.stringify(t));
    check('iso: PRODUCT の段を外し、写真のフォルダが出る', !/PRODUCT/.test(t) && /写真/.test(t) && /R7_BD|イメージの試験工事/.test(t));
    if (shots) await page.screenshot({ path: path.join(shots, 'archive-iso.png') });
    await ctx.close();
  }
  // 壊れた RAR は理由を出して断る
  {
    const { ctx, page } = await start();
    await drop(page, '壊れ.rar', Buffer.from('Rar!\x1a\x07\x01\x00\x00\x00', 'latin1'));
    await page.waitForTimeout(1500);
    const st = await page.evaluate(() => document.getElementById('loading-status').innerText);
    check('rar: 壊れたものは理由を出す', /RAR/.test(st), st);
    await ctx.close();
  }
} finally {
  await browser.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて通りました');
process.exit(errors.length ? 1 : 0);
