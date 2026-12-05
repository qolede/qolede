// 使う人の目で通しで使った確認 (0.1011) の直しの煙試験 (0.1040 から)。小さな工事の成果品を開き、検査員・受注者がつまずいた所が直っているかを見る。
//   node tests/regress/usability-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
//   ブラウザは既定で Edge。QD_BROWSER にほかの Chromium の実行ファイルを指定できる
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], shots = process.argv[3];
const B = s => Buffer.from(s, 'utf8');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEklEQVR4nGP4z8CAB+GTG8HSALfKY52fTcuYAAAAAElFTkSuQmCC', 'base64');
const meet = (n, name, kind, day, file) => `<打合せ簿情報><シリアル番号>${n}</シリアル番号><打合せ簿名称>${name}</打合せ簿名称><管理区分>0</管理区分><打合せ簿種類>${kind}</打合せ簿種類><発行者>受注者</発行者><発行日付>${day}</発行日付>` +
  `<打合せ簿オリジナルファイル情報><打合せ簿オリジナルファイル名>${file}</打合せ簿オリジナルファイル名></打合せ簿オリジナルファイル情報></打合せ簿情報>`;
const files = {
  'INDEX_C.XML': B('<?xml version="1.0" encoding="UTF-8"?>\n<constdata DTD_version="09"><基礎情報><メディア番号>1</メディア番号><適用要領基準>土木202602-01</適用要領基準></基礎情報><工事件名等><工事名称>通しの試験工事</工事名称><工期開始日>2026-05-01</工期開始日><工期終了日>2026-10-31</工期終了日></工事件名等></constdata>'),
  'MEET/MEET.XML': B('<?xml version="1.0" encoding="UTF-8"?>\n<meetdata DTD_version="05">' +
    meet(1, '施工計画書の提出', '提出', '2026-05-10', 'MEET0001.PNG') + meet(2, '段階確認願', '確認', '2026-08-01', 'MEET0002.PNG') + meet(3, '材料の承諾', '承諾', '2026-06-01', 'MEET0003.PNG') + '</meetdata>'),
  'MEET/ORG/MEET0001.PNG': PNG,
  'MEET/ORG/MEET0003.PNG': PNG
};
const data = Object.fromEntries(Object.entries(files).map(([n, b]) => [n, b.toString('base64')]));
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
const open = async (names) => {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce', locale: 'ja-JP' });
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
  await page.waitForTimeout(1200);
  return { ctx, page };
};
const row = (page, t) => page.locator('#file-tree .tree-row', { hasText: t }).first();
try {
  const { ctx, page } = await open(Object.keys(files));
  // ---- 0.1040 #1 管理ファイルにあって無いファイルを、ツリーと一覧に「ファイルなし」で残す ----
  if (shots) await page.screenshot({ path: path.join(shots, 'usability-open.png') });
  await row(page, 'MEET').click(); await page.waitForTimeout(800);
  const table = await page.evaluate(() => [...document.querySelectorAll('.record-table tbody tr')].map(tr => ({ miss: tr.classList.contains('rt-missing-row'), t: tr.textContent })));
  check('一覧に 3 行 (無いファイルも)', table.length === 3, String(table.length));
  check('無いファイルの行に印', table.some(r => r.miss && /MEET0002\.PNG.*ファイルなし/.test(r.t)));
  check('一覧のタイルにも印', await page.evaluate(() => !!document.querySelector('.gallery-item.is-missing .gallery-missing-badge')));
  await row(page, '確認 (1)').locator('.tree-twisty').click(); await page.waitForTimeout(400);
  check('ツリーに「ファイルなし」の行', await row(page, '段階確認願').evaluate(e => e.classList.contains('is-missing') && /ファイルなし/.test(e.textContent)));
  await row(page, '段階確認願').click(); await page.waitForTimeout(800);
  check('開くと無いことを書く', /MEET0002\.PNG」は管理ファイルに書かれていますが、電子成果品の中にありません/.test(await page.locator('#unsupported-main').textContent()));
  check('属性に管理ファイルの記録', await page.evaluate(() => /段階確認願/.test(document.getElementById('overlay-attr').textContent) && /電子成果品の中にありません/.test(document.getElementById('overlay-attr').textContent)));
  if (shots) await page.screenshot({ path: path.join(shots, 'usability-1040.png') });
  await ctx.close();
} catch (e) {
  check('例外', false, e && e.stack || String(e));
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'エラーなし');
process.exit(errors.length ? 1 : 0);
