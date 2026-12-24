// 簡易整合確認の煙試験 (0.963): 小さな工事の成果品 (管理ファイル・DTD・写真) を開くと、下の状態表示に「簡易整合確認: 誤り n・注意 n」が出て、
// 押すと簡易整合確認だけの一覧が開き、書かれたファイルが無い・日付の形・管理ファイルに無いファイルが載ること。管理ファイルの無いフォルダでは出ないこと。
//   node tests/regress/spec-check-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], shots = process.argv[3];
const sj = s => Buffer.from(new TextEncoder().encode(s));   // 中身は UTF-8 で書き、宣言だけを変える (ブラウザが宣言で読む)
const B = s => Buffer.from(s, 'utf8');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEklEQVR4nGP4z8CAB+GTG8HSALfKY52fTcuYAAAAAElFTkSuQmCC', 'base64');
const files = {
  'INDEX_C.XML': sj('<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE constdata SYSTEM "INDE_C08.DTD">\n<constdata DTD_version="08"><基礎情報><適用要領基準>土木202603-01</適用要領基準><写真フォルダ名>PHOTO</写真フォルダ名></基礎情報><工事件名>簡易整合確認の試験工事</工事件名><工期開始日>2026-05-01</工期開始日><工期終了日>2026-04-30</工期終了日></constdata>'),
  'INDE_C08.DTD': B('<!ELEMENT constdata (基礎情報,工事件名)>\n<!ELEMENT 基礎情報 (適用要領基準,写真フォルダ名?)>\n<!ELEMENT 適用要領基準 (#PCDATA)>\n<!ELEMENT 写真フォルダ名 (#PCDATA)>\n<!ELEMENT 工事件名 (#PCDATA)>\n<!ELEMENT 工期開始日 (#PCDATA)>\n<!ELEMENT 工期終了日 (#PCDATA)>'),
  'PHOTO/PHOTO.XML': sj('<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE photodata SYSTEM "PHOTO05.DTD">\n<photodata><写真情報><シリアル番号>1</シリアル番号><写真ファイル名>P0000001.PNG</写真ファイル名><撮影年月日>2026-04-01</撮影年月日></写真情報>' +
    '<写真情報><シリアル番号>2</シリアル番号><写真ファイル名>P0000002.PNG</写真ファイル名><撮影年月日>2026/04/02</撮影年月日></写真情報></photodata>'),
  'PHOTO/PHOTO05.DTD': B('<!ELEMENT photodata (写真情報+)>\n<!ELEMENT 写真情報 (シリアル番号,写真ファイル名,撮影年月日)>\n<!ELEMENT シリアル番号 (#PCDATA)>\n<!ELEMENT 写真ファイル名 (#PCDATA)>\n<!ELEMENT 撮影年月日 (#PCDATA)>'),
  'PHOTO/PIC/P0000001.PNG': PNG,
  'PHOTO/PIC/P0000009.PNG': PNG,
  'OTHER/INDEX_C.XLM': B('x'),   // 【追加 0.989】管理ファイルの名前の打ち間違い (別の根)
  // 【追加 0.9461】埋め込んだフォントと埋め込んでいない Helvetica が混ざった PDF (文字探しは rust/kernels の pdf_facts。Worker で動く)
  'DOC/A.PDF': B('%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n' +
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 4 0 R /F2 6 0 R >> >> >>\nendobj\n' +
    '4 0 obj\n<< /Type /Font /Subtype /TrueType /BaseFont /AAAAAA+DejaVuSans /FontDescriptor 5 0 R >>\nendobj\n' +
    '5 0 obj\n<< /Type /FontDescriptor /FontName /AAAAAA+DejaVuSans /FontFile2 9 0 R >>\nendobj\n6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\ntrailer\n<< /Root 1 0 R /Size 7 >>\n%%EOF')
};
const data = Object.fromEntries(Object.entries(files).map(([n, b]) => [n, b.toString('base64')]));
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
const open = async (names) => {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.exposeFunction('__qdRead', n => data[n]);
  await page.addInitScript(ns => {
    const dir = (name, prefix) => ({ kind: 'directory', name, async *values() {
      const here = new Set();
      for (const n of ns) {
        if (!n.startsWith(prefix)) continue;
        const rest = n.slice(prefix.length), i = rest.indexOf('/');
        if (i < 0) yield { kind: 'file', name: rest, getFile: async () => { const b = atob(await window.__qdRead(n)), u = new Uint8Array(b.length); for (let k = 0; k < b.length; k++) u[k] = b.charCodeAt(k); return new File([u], rest, { lastModified: 0 }); } };
        else { const d = rest.slice(0, i); if (!here.has(d)) { here.add(d); yield dir(d, prefix + d + '/'); } }
      }
    } });
    window.showDirectoryPicker = async () => dir('工事', '');
  }, names);
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  return { ctx, page };
};
try {
  const { ctx, page } = await open(Object.keys(files).filter(n => n !== 'DOC/A.PDF'));   // 【変更 0.9461】PDF は下の別の回で
  await page.waitForFunction(() => { const b = document.getElementById('sb-spec'); return b && !b.hidden && !/調べています/.test(b.textContent); }, null, { timeout: 15000 }).catch(() => {});
  const label = await page.evaluate(() => document.getElementById('sb-spec')?.textContent || '');
  check('状態表示に簡易整合確認の件数が出る', /簡易整合確認: 誤り 3・注意 [1-9]/.test(label), label);   // 【変更 0.989】工期の前後・INDEX_C.XLM で誤り 3
  await page.click('#sb-spec');
  await page.waitForSelector('#overlay-readlog:not([hidden])', { timeout: 5000 });
  const rows = await page.evaluate(() => [...document.querySelectorAll('#readlog-tbody tr')].map(tr => tr.textContent));
  const all = rows.join('\n');
  check('簡易整合確認だけの一覧が開く', rows.length >= 3, String(rows.length));
  check('書かれたファイルが無い', /P0000002\.PNG が、このフォルダの下にありません/.test(all));
  check('日付の形', /2026\/04\/02/.test(all));
  check('管理ファイルに無いファイル', /P0000009\.PNG.*管理ファイル \(PHOTO\.XML\) に書かれていない/.test(all));
  check('版が出る', /適用要領基準 土木202603-01/.test(all));
  // 【追加 0.989】直し方・工期の前後・打ち間違い・PIC の形式・CSV
  check('工期の前後', /工期の始まり \(2026-05-01\) が終わり \(2026-04-30\) より後/.test(all));
  check('打ち間違い', /INDEX_C\.XLM.*管理ファイルの名前が INDEX_C\.XML ではありません/.test(all));
  check('PIC の形式', /PHOTO\/PIC に JPEG でないファイルが 2 個/.test(all));
  check('直し方が字下げで出る', await page.evaluate(() => document.querySelectorAll('#readlog-tbody .readlog-fix').length >= 3 && /^→ 直し方: /.test(document.querySelector('#readlog-tbody .readlog-fix').textContent)));
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }), page.click('#readlog-csv')]);
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  // file:// の頁から blob を落とすと、試験の Chromium は download 属性の名前を使わないことがある (信憑性確認の CSV も同じ)
  check('CSV の名前', ['簡易整合確認.csv', 'download'].includes(dl.suggestedFilename()), dl.suggestedFilename());
  check('CSV の見出しと BOM', csv.startsWith('\uFEFF"No.","区分","ファイル","内容","直し方"'), csv.slice(0, 40));
  check('CSV に誤りと直し方が同じ行に', /"誤り","[^"]*INDEX_C\.XML","工期の始まり[^"]*","契約書の工期/.test(csv));
  check('公式の代わりではないと書く', await page.evaluate(() => /公式の電子納品チェックシステムの代わりではありません/.test(document.getElementById('readlog-note').textContent)));
  // 【修正】読み取り結果には、形式の集計 (後から数え終わる) が「判定できない」とする OTHER/INDEX_C.XLM の 1 件だけが出る。前は「問題」が 1 つも無いことを見ていて、集計が先に終わると落ちた
  await page.waitForFunction(() => { const b = document.getElementById('sb-formats'); return !b || !/調べています/.test(b.textContent); }, null, { timeout: 15000 });
  const sbLog = await page.evaluate(() => { const b = document.getElementById('sb-readlog'); return !b || b.hidden ? '' : b.textContent; });
  check('読み取り結果の件数に簡易整合確認を混ぜない', sbLog === '' || /読み取り結果 1 /.test(sbLog), sbLog);
  if (shots) await page.screenshot({ path: path.join(shots, 'spec-check.png') });
  await ctx.close();
  const o2 = await open(['PHOTO/PIC/P0000001.PNG']);
  await o2.page.waitForTimeout(1500);
  check('管理ファイルの無いフォルダでは出さない', await o2.page.evaluate(() => document.getElementById('sb-spec').hidden));
  await o2.ctx.close();
  // 【追加 0.9461】PDF のフォントの埋め込み (文字探しは rust/kernels の pdf_facts。Worker に部品を渡して動く)
  const o3 = await open(['INDEX_C.XML', 'INDE_C08.DTD', 'DOC/A.PDF']);
  await o3.page.waitForFunction(() => { const b = document.getElementById('sb-spec'); return b && !b.hidden && !/調べています/.test(b.textContent); }, null, { timeout: 15000 }).catch(() => {});
  await o3.page.click('#sb-spec');
  await o3.page.waitForSelector('#overlay-readlog:not([hidden])', { timeout: 5000 });
  const all3 = await o3.page.evaluate(() => [...document.querySelectorAll('#readlog-tbody tr')].map(tr => tr.textContent).join('\n'));
  check('PDF のフォントの埋め込み (部品の文字探し)', /A\.PDF.*PDF のフォントが埋め込まれていません \(1 個。ほかは埋め込み済み\)/.test(all3), all3.slice(0, 300));
  await o3.ctx.close();
} catch (e) {
  check('例外', false, e && e.stack || String(e));
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて ok');
process.exit(errors.length ? 1 : 0);
