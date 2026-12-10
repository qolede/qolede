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
const JPG = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAGAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwB1FFFesecf/9k=', 'base64');
// 写真 4 枚: 写真区分・工種・種別・細別の段が分かれ、舗装工 › アスファルト舗装工 › 表層 は子が 1 つだけの段 (0.1041 の #2・#13)
const PHOTOS = [['着手前及び完成写真', '道路改良工', '', '', '着手前 全景'], ['着手前及び完成写真', '道路改良工', '', '', '完成 全景'],
  ['施工状況写真', '道路土工', '掘削工', '', '掘削状況'], ['施工状況写真', '舗装工', 'アスファルト舗装工', '表層', '表層 敷均し']];
const photo = (i, [k, ko, shu, sai, t]) => `<写真情報><写真ファイル情報><シリアル番号>${i}</シリアル番号><写真ファイル名>P000000${i}.JPG</写真ファイル名><メディア番号>1</メディア番号></写真ファイル情報>` +
  `<撮影工種区分><写真-大分類>工事</写真-大分類><写真区分>${k}</写真区分><工種>${ko}</工種>${shu ? '<種別>' + shu + '</種別>' : ''}${sai ? '<細別>' + sai + '</細別>' : ''}<写真タイトル>${t}</写真タイトル></撮影工種区分>` +
  `<撮影情報><撮影年月日>${i === 4 ? '2026-11-04' : '2026-06-0' + i}</撮影年月日></撮影情報><代表写真>${i === 2 ? 1 : 0}</代表写真><提出頻度写真>0</提出頻度写真></写真情報>`;
const meet = (n, name, kind, day, file) => `<打合せ簿情報><シリアル番号>${n}</シリアル番号><打合せ簿名称>${name}</打合せ簿名称><管理区分>0</管理区分><打合せ簿種類>${kind}</打合せ簿種類><発行者>受注者</発行者><発行日付>${day}</発行日付>` +
  `<打合せ簿オリジナルファイル情報><打合せ簿オリジナルファイル名>${file}</打合せ簿オリジナルファイル名></打合せ簿オリジナルファイル情報></打合せ簿情報>`;
const files = {
  'INDEX_C.XML': B('<?xml version="1.0" encoding="UTF-8"?>\n<constdata DTD_version="09"><基礎情報><メディア番号>1</メディア番号><適用要領基準>土木202602-01</適用要領基準></基礎情報><工事件名等><工事名称>通しの試験工事</工事名称><工期開始日>2026-05-01</工期開始日><工期終了日>2026-10-31</工期終了日></工事件名等>' +
    '<場所情報><測地系>01</測地系><水系-路線情報><対象水系路線名>国道000号</対象水系路線名><測点情報><起点側測点-n>0</起点側測点-n><終点側測点-n>10</終点側測点-n></測点情報></水系-路線情報></場所情報></constdata>'),
  'MEET/MEET.XML': B('<?xml version="1.0" encoding="UTF-8"?>\n<meetdata DTD_version="05">' +
    meet(1, '施工計画書の提出', '提出', '2026-05-10', 'MEET0001.PNG') + meet(2, '段階確認願', '確認', '2026-08-01', 'MEET0002.PNG') + meet(3, '材料の承諾', '承諾', '2026-06-01', 'MEET0003.PNG') + '</meetdata>'),
  'MEET/ORG/MEET0001.PNG': PNG,
  'MEET/ORG/MEET0003.PNG': PNG,
  'PHOTO/PHOTO.XML': B('<?xml version="1.0" encoding="UTF-8"?>\n<photodata DTD_version="05"><基礎情報><写真フォルダ名>PHOTO/PIC</写真フォルダ名></基礎情報>' + PHOTOS.map((p, i) => photo(i + 1, p)).join('') + '</photodata>'),
  'OTHRS/OTHRS.XML': B('<?xml version="1.0" encoding="UTF-8"?>\n<othrsdata DTD_version="05"><基礎情報><その他フォルダ名>OTHRS</その他フォルダ名></基礎情報><サブフォルダ情報><サブフォルダ名>ORG001</サブフォルダ名><サブフォルダ日本語名>出来形管理資料</サブフォルダ日本語名>' +
    '<その他資料情報><シリアル番号>1</シリアル番号><資料名>出来形図表</資料名><オリジナルファイル名>OTH0001.PNG</オリジナルファイル名></その他資料情報></サブフォルダ情報></othrsdata>'),
  'OTHRS/ORG001/OTH0001.PNG': PNG,
  'REGISTER/ORG001/REG0001.PNG': PNG,
  ...Object.fromEntries(PHOTOS.map((p, i) => ['PHOTO/PIC/P000000' + (i + 1) + '.JPG', JPG]))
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
const expand = async (page, t) => { const r = row(page, t); if (await r.getAttribute('aria-expanded') === 'false') { await r.locator('.tree-twisty').click(); await page.waitForTimeout(300); } };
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
  // ---- 0.1041 #2 写真から ▶ で分類の段に止まらず次の写真へ、#13 子が 1 つの段は 1 行にまとめる ----
  await page.locator('#tb-root').click(); await page.waitForTimeout(600);
  await expand(page, 'PHOTO'); await expand(page, '施工状況写真');
  const names = await page.evaluate(() => [...document.querySelectorAll('#file-tree .tree-row')].map(e => e.textContent));
  check('子が 1 つの段をまとめる', names.some(t => /舗装工 › アスファルト舗装工 › 表層/.test(t)), names.filter(t => /舗装/.test(t)).join(' | '));
  const titles = PHOTOS.map(p => p[4]);
  await expand(page, '着手前及び完成写真'); await expand(page, '道路改良工');
  await row(page, '着手前 全景').click(); await page.waitForTimeout(800);
  const stops = [];
  for (let n = 0; n < 8 && !(await page.locator('#dock-next').isDisabled()); n++) {
    await page.locator('#dock-next').click(); await page.waitForTimeout(600);
    stops.push(((await page.locator('#file-tree .tree-row.selected').first().textContent()) || '').trim());
  }
  check('写真から ▶ で写真だけを順に', stops.slice(0, 3).join('/') === titles.slice(1).join('/'), stops.join(' → '));
  await row(page, '掘削状況').click(); await page.waitForTimeout(600);
  await page.locator('#dock-prev').click(); await page.waitForTimeout(600);
  check('◀ でも写真へ戻る', ((await page.locator('#file-tree .tree-row.selected').first().textContent()) || '').trim() === '完成 全景');
  if (shots) await page.screenshot({ path: path.join(shots, 'usability-1041.png') });
  // ---- 0.1042 #3 全体情報に深い項目 (測点情報) とまとまりの小見出し、#14 REGISTER/ORG001 に OTHRS/ORG001 の日本語名を付けない ----
  await page.locator('#tb-root').click(); await page.waitForTimeout(600);
  const overall = await page.evaluate(() => document.getElementById('overlay-attr').innerText);
  check('全体情報に測点情報', /水系-路線情報 › 測点情報/.test(overall) && /終点側測点-n\s+10/.test(overall), overall.slice(0, 80));
  check('全体情報に合計の大きさと媒体 (0.1048 #16)', /合計の大きさ[\s\S]*収まる媒体\s+CD-R \(700 MB\) 1 枚/.test(overall));
  check('0 件の分類は薄く (0.1048 #12)', await row(page, '指示').evaluate(e => e.classList.contains('is-empty-group')));
  check('コードに意味を添える (0.1043 #4)', /測地系\s+01 \(世界測地系 JGD2000\)/.test(overall));
  await page.locator('#tb-mode-folder').click(); await page.waitForTimeout(800);
  await expand(page, 'REGISTER'); await expand(page, 'OTHRS');
  const folderRows = await page.evaluate(() => [...document.querySelectorAll('#file-tree .tree-row')].map(e => e.textContent.trim()));
  check('REGISTER の ORG001 に別の日本語名を付けない', folderRows.filter(t => /出来形管理資料/.test(t)).length === 1 && folderRows.some(t => /^[▶▼]?ORG001/.test(t)), folderRows.filter(t => /ORG001/.test(t)).join(' | '));
  if (shots) await page.screenshot({ path: path.join(shots, 'usability-1042.png') });
  // ---- 0.1044 #6 簡易整合確認で撮影年月日を工期と比べる ----
  await page.waitForFunction(() => /誤り|気になる/.test(document.getElementById('sb-spec')?.textContent || ''), null, { timeout: 30000 });
  await page.locator('#sb-spec').click(); await page.waitForTimeout(1200);
  const spec = await page.evaluate(() => document.body.innerText);
  check('簡易整合確認で工期の外の撮影日', /撮影年月日が工期の終わりより後です \(2026-11-04。工期の終わり 2026-10-31\)/.test(spec));   // 【変更 0.1062】common/photo-check の文
  if (shots) await page.screenshot({ path: path.join(shots, 'usability-1044.png') });
  await page.keyboard.press('Escape'); await page.waitForTimeout(400);
  // ---- 0.1045 #8 一覧の見出しで並べ替え、#11 検索の Enter で開く、#5 代表写真で絞る ----
  await page.locator('#tb-mode-class').click().catch(() => {}); await page.waitForTimeout(600);
  await row(page, 'MEET').click(); await page.waitForTimeout(800);
  await page.locator('.record-table th[data-sort="発行日付"]').click(); await page.waitForTimeout(500);
  const sorted = await page.evaluate(() => [...document.querySelectorAll('.record-table tbody tr td.rt-name')].map(td => td.textContent.replace('ファイルなし', '')).join(','));
  check('見出しで並べ替え', sorted === 'MEET0001.PNG,MEET0003.PNG,MEET0002.PNG', sorted);
  await page.fill('#tb-search', 'P0000003'); await page.locator('#tb-search').press('Enter'); await page.waitForTimeout(1000);
  const opened = ((await page.locator('#file-tree .tree-row.selected').first().textContent()) || '').trim();
  check('検索で 1 件なら Enter で開く', /掘削状況$/.test(opened), opened);
  await page.fill('#tb-search', ''); await page.locator('#tb-search').dispatchEvent('input'); await page.waitForTimeout(500);
  await page.evaluate(() => { const b = document.querySelector('#search-kinds button[data-kind="rep"]'); b && b.click(); }); await page.waitForTimeout(600);
  const repRows = await page.evaluate(() => [...document.querySelectorAll('#file-tree .tree-row')].filter(e => !e.querySelector('.tree-twisty') || e.getAttribute('aria-expanded') === null).map(e => e.textContent.trim()));
  check('代表写真だけに絞る', repRows.some(t => /完成 全景$/.test(t)) && !repRows.some(t => /着手前 全景$|掘削状況$/.test(t)), repRows.join(' | '));
  if (shots) await page.screenshot({ path: path.join(shots, 'usability-1045.png') });
  await ctx.close();
} catch (e) {
  check('例外', false, e && e.stack || String(e));
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'エラーなし');
process.exit(errors.length ? 1 : 0);
