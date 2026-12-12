// 工事写真台帳の煙試験 (0.965): 写真 (JPEG 横・縦・壊れたもの) と PHOTO.XML・INDEX_C.XML の小さな成果品を開き、
// 印刷パネルの「工事写真台帳…」から、件数とページ数・表紙 (工事番号・工期は和暦西暦併記)・毎ページの頭とページ番号・分類の見出し・
// 説明の「…(続き)」と要確認・表示できない写真の枠・部に分ける (201 枚) を確かめる。window.print は差し替えて、紙面を写し取る。
//   node tests/regress/photo-album-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], shots = process.argv[3];
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };

// 見本の写真をブラウザーで作る (横 1600×1200・縦 1200×1600、番号の字入り)
const maker = await browser.newPage();
const jpeg = (w, h, label, hue) => maker.evaluate(([w, h, label, hue]) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = 'hsl(' + hue + ',45%,62%)'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#1b5e20'; g.fillRect(w * 0.08, h * 0.62, w * 0.36, h * 0.3);
  g.fillStyle = '#fff'; g.font = 'bold ' + Math.round(h / 6) + 'px sans-serif'; g.fillText(label, w * 0.1, h * 0.35);
  return c.toDataURL('image/jpeg', 0.8).split(',')[1];
}, [w, h, label, hue]);
const pics = [];
for (let k = 1; k <= 5; k++) pics.push(await jpeg(k === 2 ? 1200 : 1600, k === 2 ? 1600 : 1200, 'P' + k, k * 60));
const small = await jpeg(320, 240, 'S', 200);
await maker.close();

const rec = (n, cls, kind, title, date, extra = '') => '<写真情報><シリアル番号>' + n + '</シリアル番号><写真ファイル情報><写真ファイル名>P' + String(n).padStart(7, '0') + '.JPG</写真ファイル名></写真ファイル情報>' +
  '<撮影工種区分><写真-大分類>工事</写真-大分類><写真区分>' + cls + '</写真区分><工種>' + kind + '</工種></撮影工種区分><写真タイトル>' + title + '</写真タイトル>' +
  '<付加情報><撮影箇所>No.' + n + '</撮影箇所></付加情報><撮影情報><撮影年月日>' + date + '</撮影年月日></撮影情報>' + extra + '</写真情報>';
const INDEX = '<?xml version="1.0" encoding="UTF-8"?>\n<constdata DTD_version="05"><基礎情報><写真フォルダ名>PHOTO</写真フォルダ名></基礎情報>' +
  '<工事件名等><発注年度>2026</発注年度><工事番号>123</工事番号><工事名称>写真台帳の試験工事</工事名称><工期開始日>2026-04-21</工期開始日><工期終了日>2026-12-19</工期終了日>' +
  '<住所情報><住所>○○県○○市○○町</住所></住所情報></工事件名等><発注者情報><発注者機関事務所名>○○事務所</発注者機関事務所名></発注者情報><受注者情報><受注者名>○○建設</受注者名></受注者情報></constdata>';
const long = '<施工管理値>' + '幅 3.02 m、高さ 1.51 m、'.repeat(40) + '</施工管理値>';
const photoXml = (recs) => '<?xml version="1.0" encoding="UTF-8"?>\n<photodata DTD_version="05">' + recs.join('') + '</photodata>';
const smallSet = {
  'INDEX_C.XML': Buffer.from(INDEX),
  'PHOTO/PHOTO.XML': Buffer.from(photoXml([
    rec(1, '着手前及び完成写真', '道路土工', '着手前', '2026-04-21'), rec(2, '着手前及び完成写真', '道路土工', '着手前 縦', '2026-04-21'),
    rec(3, '施工状況写真', '道路土工', '掘削', '2026-05-12', long), rec(4, '施工状況写真', '道路土工', '盛土', ''), rec(5, '施工状況写真', '舗装工', '舗装', '2026-12-04'),
    rec(6, '施工状況写真', '舗装工', '壊れた写真', '2026-12-04')])),
  'PHOTO/PIC/P0000001.JPG': Buffer.from(pics[0], 'base64'), 'PHOTO/PIC/P0000002.JPG': Buffer.from(pics[1], 'base64'),
  'PHOTO/PIC/P0000003.JPG': Buffer.from(pics[2], 'base64'), 'PHOTO/PIC/P0000004.JPG': Buffer.from(pics[3], 'base64'),
  'PHOTO/PIC/P0000005.JPG': Buffer.from(pics[4], 'base64'), 'PHOTO/PIC/P0000006.JPG': Buffer.from('壊れています'),
};
// 【追加 0.3443】参考図のある成果品 (No.1・No.3 が同じ位置図、No.4 が平面図。平面図はファイルが無い)
const refInfo = (f, t) => '<参考図情報><参考図ファイル名>' + f + '</参考図ファイル名><参考図タイトル>' + t + '</参考図タイトル></参考図情報>';
const refSet = { ...smallSet,
  'PHOTO/PHOTO.XML': Buffer.from(photoXml([
    rec(1, '着手前及び完成写真', '道路土工', '着手前', '2026-04-21', refInfo('D0000001.JPG', '位置図')), rec(2, '着手前及び完成写真', '道路土工', '着手前 縦', '2026-04-21'),
    rec(3, '施工状況写真', '道路土工', '掘削', '2026-05-12', refInfo('D0000001.JPG', '位置図')), rec(4, '施工状況写真', '道路土工', '盛土', '2026-05-13', refInfo('D0000002.JPG', '平面図')),
    rec(5, '施工状況写真', '舗装工', '舗装', '2026-12-04'), rec(6, '施工状況写真', '舗装工', '舗装 2', '2026-12-04')])),
  'PHOTO/DRA/D0000001.JPG': Buffer.from(pics[4], 'base64'), 'PHOTO/PIC/P0000006.JPG': Buffer.from(pics[0], 'base64') };
const bigSet = { 'INDEX_C.XML': Buffer.from(INDEX) };
const bigRecs = [];
for (let n = 1; n <= 201; n++) {
  bigRecs.push(rec(n, n <= 150 ? '施工状況写真' : '品質管理写真', '道路土工', '写真 ' + n, '2026-06-01'));
  bigSet['PHOTO/PIC/P' + String(n).padStart(7, '0') + '.JPG'] = Buffer.from(small, 'base64');
}
bigSet['PHOTO/PHOTO.XML'] = Buffer.from(photoXml(bigRecs));

const open = async (files) => {
  const data = Object.fromEntries(Object.entries(files).map(([n, b]) => [n, b.toString('base64')]));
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
    // 印刷画面の代わりに、紙面を写し取る (絵は data: URL にして、片付けの後でも見られるように)
    window.print = () => {
      const root = document.getElementById('print-root').cloneNode(true);
      const src = [...document.querySelectorAll('#print-root img')];
      [...root.querySelectorAll('img')].forEach((im, k) => {
        const o = src[k], c = document.createElement('canvas');
        c.width = o.naturalWidth; c.height = o.naturalHeight; c.getContext('2d').drawImage(o, 0, 0);
        im.dataset.nw = String(o.naturalWidth);
        im.src = c.toDataURL('image/jpeg', 0.9);
      });
      window.__prints = (window.__prints || []).concat([{ html: root.innerHTML, page: document.getElementById('print-page-style').textContent }]);
    };
  }, Object.keys(files));
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  await page.waitForTimeout(800);
  return { ctx, page };
};
const openAlbum = async (page) => {
  await page.keyboard.press('Escape');
  await page.click('#tb-print');
  await page.waitForSelector('#pr-album', { timeout: 5000 });
  await page.click('#pr-album');
  await page.waitForSelector('#pr-album-sum', { timeout: 5000 });
  return page.evaluate(() => document.getElementById('pr-album-sum').textContent);
};
const printOnce = async (page, n) => {
  await page.click('#pr-go');
  await page.waitForFunction(k => (window.__prints || []).length >= k, n, { timeout: 60000 });
  await page.waitForTimeout(300);
};
try {
  // ---- 小さな成果品 ----
  const { ctx, page } = await open(smallSet);
  const sum = await openAlbum(page);
  check('件数とページ数', /写真 6 枚 \/ A4 縦・3 枚ずつ \/ 表紙 1\+写真 2 = 計 3 ページ/.test(sum), sum);
  await printOnce(page, 1);
  const got = await page.evaluate(() => {
    const p = window.__prints[0];
    const d = document.createElement('div'); d.innerHTML = p.html;
    const pages = [...d.querySelectorAll('.pa-page')];
    return { page: p.page, n: pages.length, texts: pages.map(x => x.textContent), imgs: [...d.querySelectorAll('.pa-frame img')].map(i => +i.dataset.nw),
      heads: [...d.querySelectorAll('.pa-head')].map(x => x.textContent), noimg: d.querySelectorAll('.pa-noimg').length };
  });
  check('3 ページ', got.n === 3, String(got.n));
  check('@page の余白は 0 (頭と番号は自前)', /margin: 0/.test(got.page), got.page);
  check('表紙の題・工事番号・工期 (和暦西暦併記)', /工事写真台帳/.test(got.texts[0]) && /2026年度 第 123 号/.test(got.texts[0]) && /2026\(R8\)\.4\.21 〜 2026\(R8\)\.12\.19/.test(got.texts[0]), got.texts[0]);
  check('表紙に工事箇所・発注者・施工者・枚数', /○○県○○市○○町/.test(got.texts[0]) && /○○事務所/.test(got.texts[0]) && /○○建設/.test(got.texts[0]) && /6 枚/.test(got.texts[0]));
  check('毎ページの頭とページ番号', /工事写真台帳/.test(got.texts[1]) && /写真台帳の試験工事/.test(got.texts[1]) && /2 \/ 3/.test(got.texts[1]) && /3 \/ 3/.test(got.texts[2]));
  check('撮影年月日は和暦西暦併記', /2026\(R8\)\.5\.12/.test(got.texts[1] + got.texts[2]));
  check('分類の見出し', got.heads.length >= 2 && got.heads.some(h => /着手前及び完成写真/.test(h)) && got.heads.some(h => /施工状況写真/.test(h)), got.heads.join(' | '));
  check('写真は縮めて載る (横 882 画素以下)', got.imgs.length === 5 && got.imgs.every(w => w > 100 && w <= 882), got.imgs.join(','));
  check('壊れた写真は「表示できません」の枠', got.noimg === 1);
  check('長い説明は「…(続き)」', /…\(続き\)/.test(got.texts.join('')));
  const checks = await page.evaluate(() => document.querySelector('.pr-album-checks')?.textContent || '');
  check('要確認がパネルに出る', /要確認 2 件/.test(checks) && /No\.3/.test(checks) && /P0000006\.JPG/.test(checks), checks);
  check('片付けで印刷の箱が空になる', await page.evaluate(() => document.getElementById('print-root').childElementCount === 0 && !document.querySelector('.pa-measure')));
  // 2 枚の様式・表紙なし
  await page.selectOption('[data-album="albumPer"]', '2');
  await page.click('[data-album="albumCover"]');
  const sum2 = await page.evaluate(() => document.getElementById('pr-album-sum').textContent);
  check('2 枚・表紙なし (分類ごとに 2 枚ずつ 3 ページ)', /A4 縦・2 枚ずつ \/ 計 3 ページ/.test(sum2), sum2);
  if (shots) {
    // 紙面を別の画面に出して撮る (1 回目の印刷の分。本体の CSS を写す)
    const css = await page.evaluate(() => [...document.querySelectorAll('style')].map(s => s.textContent).join('\n'));
    const html0 = await page.evaluate(() => window.__prints[0].html);
    const view = await ctx.newPage();
    await view.setContent('<!doctype html><html><head><meta charset="utf-8"><style>' + css + '</style><style>#print-root{display:block!important} body{background:#888;margin:0;padding:8mm}.pa-page{margin-bottom:8mm}</style></head><body><div id="print-root">' + html0 + '</div></body></html>');
    const els = await view.$$('.pa-page');
    for (let k = 0; k < els.length; k++) await els[k].screenshot({ path: path.join(shots, 'album-page' + (k + 1) + '.png') });
    await view.close();
  }
  // ---- 【追加 0.3472】台帳に載せる写真を 1 枚ずつ選ぶ ----
  await page.selectOption('[data-album="albumPer"]', '3');
  await page.selectOption('[data-album="albumRange"]', 'pick');
  const sp0 = await page.evaluate(() => ({ sum: document.getElementById('pr-album-sum').textContent, go: document.getElementById('pr-go')?.disabled, open: document.getElementById('pr-album-pick')?.open, n: document.querySelectorAll('#pr-album-pick input[data-pick]').length }));
  check('選ぶ前は「まだ選んでいません」で印刷は押せない', /まだ選んでいません/.test(sp0.sum) && sp0.go === true && sp0.open === true && sp0.n === 6, JSON.stringify(sp0));
  await page.locator('#pr-album-pick input[data-pick="工事/PHOTO/PIC/P0000003.JPG"]').check();
  await page.locator('#pr-album-pick input[data-pick-group]').first().check();   // 最初の分類 (着手前及び完成写真の 2 枚) を全部
  const sp1 = await page.evaluate(() => ({ sum: document.getElementById('pr-album-sum').textContent, go: document.getElementById('pr-go')?.disabled,
    opt: document.querySelector('[data-album="albumRange"] option[value="pick"]').textContent, focus: document.activeElement?.dataset?.pickGroup,
    mixed: [...document.querySelectorAll('#pr-album-pick input[data-pick-group]')].map(x => x.indeterminate ? 'm' : x.checked ? 'c' : '-').join(''),
    kept: localStorage.getItem([...Array(localStorage.length).keys()].map(k => localStorage.key(k)).find(k => k.startsWith('qolede-album-pick:')) || '') }));
  check('3 枚選ぶと要約・範囲の数が変わる', /対象: 選んだ写真 \/ 写真 3 枚/.test(sp1.sum) && sp1.go === false && /選んだ写真だけ \(3 枚\)/.test(sp1.opt), JSON.stringify(sp1));
  check('分類の印は全部・一部・なしを出す', sp1.mixed.startsWith('cm'), sp1.mixed);
  check('選びはブラウザーに残る', /P0000003\.JPG/.test(sp1.kept || ''), String(sp1.kept));
  await printOnce(page, 2);
  const pk = await page.evaluate(() => { const d = document.createElement('div'); d.innerHTML = window.__prints[1].html; return { imgs: d.querySelectorAll('.pa-frame img, .pa-noimg').length, text: d.textContent }; });
  check('選んだ 3 枚だけを台帳に', pk.imgs === 3 && /着手前 縦/.test(pk.text) && /掘削/.test(pk.text) && !/舗装/.test(pk.text), pk.imgs + '');
  await page.click('#pr-album-pick [data-pick-all="0"]');
  check('全部外す', /まだ選んでいません/.test(await page.textContent('#pr-album-sum')));
  await ctx.close();

  // ---- 201 枚 (部に分ける) ----
  const o2 = await open(bigSet);
  const s2 = await openAlbum(o2.page);
  check('201 枚の件数', /写真 201 枚/.test(s2), s2);
  const parts = await o2.page.evaluate(() => [...document.querySelectorAll('#pr-album-part option')].map(o => o.textContent));
  check('部に分ける (分類の切れ目 150 枚で)', parts.length === 2 && /第 1 部 \/ 全 2 部 \(No\.1〜150/.test(parts[0]) && /No\.151〜201/.test(parts[1]), parts.join(' | '));
  await printOnce(o2.page, 1);
  const p1 = await o2.page.evaluate(() => { const d = document.createElement('div'); d.innerHTML = window.__prints[0].html; const ps = [...d.querySelectorAll('.pa-page')]; return { n: ps.length, last: ps[ps.length - 1].textContent, head: ps[1].textContent }; });
  check('第 1 部は表紙 + 50 ページ', p1.n === 51 && /51 \/ 68/.test(p1.last), p1.n + ' ' + p1.last.slice(-12));
  check('頭に「第 1 部 / 全 2 部」', /第 1 部 \/ 全 2 部/.test(p1.head));
  const nextSel = await o2.page.evaluate(() => document.getElementById('pr-album-part')?.value);
  check('印刷の後は次の部を選んでおく', nextSel === '1', String(nextSel));
  await printOnce(o2.page, 2);
  const p2 = await o2.page.evaluate(() => { const d = document.createElement('div'); d.innerHTML = window.__prints[1].html; const ps = [...d.querySelectorAll('.pa-page')]; return { n: ps.length, first: ps[0].textContent }; });
  check('第 2 部はページ番号が続く (52 / 68 から)', p2.n === 17 && /52 \/ 68/.test(p2.first) && /第 2 部 \/ 全 2 部/.test(p2.first), p2.n + ' ' + p2.first.slice(0, 60));
  // 【追加 0.3472】201 枚から選ぶ (部の選びがあるときはパネルを作り直し、欄のスクロールを保つ)
  await o2.page.selectOption('[data-album="albumRange"]', 'pick');
  await o2.page.click('#pr-album-pick [data-pick-all="1"]');
  const bp = await o2.page.evaluate(() => ({ sum: document.getElementById('pr-album-sum').textContent, parts: document.querySelectorAll('#pr-album-part option').length }));
  check('201 枚を全部選ぶと部に分ける', /写真 201 枚/.test(bp.sum) && bp.parts === 2, JSON.stringify(bp));
  await o2.page.evaluate(() => { document.querySelector('.pr-album-pick-list').scrollTop = 300; });
  await o2.page.locator('#pr-album-pick input[data-pick="工事/PHOTO/PIC/P0000020.JPG"]').uncheck();
  const bq = await o2.page.evaluate(() => ({ sum: document.getElementById('pr-album-sum').textContent, top: document.querySelector('.pr-album-pick-list').scrollTop, f: document.activeElement?.dataset?.pick }));
  check('外すと 200 枚、スクロールとフォーカスを保つ', /写真 200 枚/.test(bq.sum) && bq.top > 0 && /P0000020/.test(bq.f || ''), JSON.stringify(bq));
  if (shots) await o2.page.locator('#print-pop, .pr-pop, [popover]').filter({ has: o2.page.locator('#pr-album-sum') }).first().screenshot({ path: path.join(shots, 'album-pick.png') }).catch(() => {});
  await o2.ctx.close();

  // ---- 【追加 0.3443】用紙・様式・巻末の参考図・説明の手直し ----
  const o3 = await open(refSet);
  const s3 = await openAlbum(o3.page);
  check('巻末の参考図のページを数える', /表紙 1\+写真 2\+巻末の参考図 3 = 計 6 ページ/.test(s3), s3);
  check('参考図の欄 (2 枚)', /巻末にまとめる \(2 枚/.test(await o3.page.evaluate(() => document.body.textContent)), '');
  // 説明の手直し: No.2 の題を変え、撮影箇所の行を消す
  await o3.page.evaluate(() => { document.querySelector('.pr-album-edit').open = true; });
  await o3.page.selectOption('#pr-album-edit-no', { index: 1 });
  const t0 = await o3.page.inputValue('#pr-album-edit-text');
  check('手直しの欄に今の説明', /着手前 縦/.test(t0) && /No\.2/.test(t0), t0);
  await o3.page.fill('#pr-album-edit-text', t0.replace(/着手前 縦/, '着手前 (北から)').split('\n').filter(l => !/撮影箇所/.test(l)).join('\n'));
  await printOnce(o3.page, 1);
  const g3 = await o3.page.evaluate(() => { const d = document.createElement('div'); d.innerHTML = window.__prints[0].html; const ps = [...d.querySelectorAll('.pa-page')]; return { n: ps.length, t: ps.map(x => x.textContent) }; });
  check('A4 縦で 6 ページ (表紙・写真 2・対応表 1・参考図 2)', g3.n === 6, String(g3.n));
  check('手直しした説明で印刷 (撮影箇所の行は消える)', /No\.2工種道路土工写真タイトル着手前 \(北から\)撮影年月日/.test(g3.t[1]), g3.t[1].slice(0, 400));
  check('写真の説明の参考図は巻末の番号', /R-01 位置図 \(巻末\)/.test(g3.t.join('')), '');
  check('対応表 (R-01 は No.1、3。R-02 は No.4)', /参考図と関連写真の対応/.test(g3.t[3]) && /R-01/.test(g3.t[3]) && /1、3/.test(g3.t[3]) && /R-02/.test(g3.t[3]), g3.t[3]);
  check('参考図のページ (R-01 に図、R-02 は「ありません」)', /参考図 R-01/.test(g3.t[4]) && /参考図 R-02/.test(g3.t[5]) && /成果品にありません/.test(g3.t[5]), g3.t[4].slice(0, 80) + ' | ' + g3.t[5].slice(0, 80));
  const shoot = async (i, name) => {
    if (!shots) return;
    const css = await o3.page.evaluate(() => [...document.querySelectorAll('style')].map(s => s.textContent).join('\n'));
    const h = await o3.page.evaluate(k => window.__prints[k].html, i);
    const view = await o3.ctx.newPage();
    await view.setContent('<!doctype html><html><head><meta charset="utf-8"><style>' + css + '</style><style>#print-root{display:block!important} body{background:#888;margin:0;padding:8mm}.pa-page{margin-bottom:8mm}</style></head><body><div id="print-root">' + h + '</div></body></html>');
    const els = await view.$$('.pa-page');
    for (let k = 0; k < els.length; k++) await els[k].screenshot({ path: path.join(shots, name + '-' + (k + 1) + '.png') });
    await view.close();
  };
  await shoot(0, 'a4p3');
  // A4 縦・6 枚 (写真の下に説明)
  await o3.page.selectOption('[data-album="albumPer"]', '6');
  await printOnce(o3.page, 2);
  const g4 = await o3.page.evaluate(() => { const d = document.createElement('div'); d.innerHTML = window.__prints[1].html; return { cells: d.querySelectorAll('.pa-cell').length, n: d.querySelectorAll('.pa-page').length }; });
  check('A4 縦・6 枚は写真の下に説明のこま', g4.cells === 6, JSON.stringify(g4));
  await shoot(1, 'a4p6');
  // A3 横・見開き 6 枚
  await o3.page.selectOption('[data-album="albumPaper"]', 'A3-land');
  const s5 = await o3.page.evaluate(() => document.getElementById('pr-album-sum').textContent);
  check('A3 横の様式', /A3 横/.test(s5), s5);
  await printOnce(o3.page, 3);
  const g5 = await o3.page.evaluate(() => { const d = document.createElement('div'); d.innerHTML = window.__prints[2].html; return { page: window.__prints[2].page, cols: d.querySelectorAll('.pa-col').length, frames: d.querySelectorAll('.pa-frame').length }; });
  check('A3 横は 420×297 mm', /size: 420mm 297mm/.test(g5.page), g5.page);
  check('A3 横は 2 列', g5.cols >= 2, JSON.stringify(g5));
  await shoot(2, 'a3l');
  // A4 横・3 枚
  await o3.page.selectOption('[data-album="albumPaper"]', 'A4-land');
  await printOnce(o3.page, 4);
  const g6 = await o3.page.evaluate(() => window.__prints[3].page);
  check('A4 横は 297×210 mm', /size: 297mm 210mm/.test(g6), g6);
  await shoot(3, 'a4l');
  await o3.ctx.close();
} catch (e) {
  check('例外', false, e && e.stack || String(e));
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて ok');
process.exit(errors.length ? 1 : 0);
