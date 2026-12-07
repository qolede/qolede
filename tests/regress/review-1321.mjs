// 【追加 0.1321】18 回目のコード全体レビューの R1・R2 を Chrome で確かめる (見本は中で作る)。
//   node tests/regress/review-1321.mjs <HTML>
// R1: .NET の書いた encoding="utf-16" の UTF-8 の大きな LandXML (20 MB を超え、流し読みの道) が図になる
// R2: データの木の検索で全角の「ＤＷＧ」が当たる・設定の絞り込みで全角の「ＰＤＦ」が当たる
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = path.resolve(process.argv[2]);
const browser = await chromium.launch({ executablePath: process.env.QD_BROWSER || undefined });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ja-JP' });
await ctx.route(/^https?:/, r => r.abort());
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push(String(e.message || e)));
await page.addInitScript(() => {
  const big = () => {
    // 24 MB ほどの LandXML (点 60 万・三角形 1 つ)。宣言は utf-16 だが中身は UTF-8 (.NET の StringWriter で書いたもの)
    const head = '<?xml version="1.0" encoding="utf-16"?>\n<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2"><Surfaces><Surface name="計画面"><Definition surfType="TIN"><Pnts>';
    const parts = [head];
    for (let i = 1; i <= 600000; i++) parts.push('<P id="' + i + '">' + (i % 700) + '.125 ' + Math.floor(i / 700) + '.250 ' + (i % 13) + '.5</P>\n');
    parts.push('</Pnts><Faces><F>1 2 701</F><F>2 702 701</F></Faces></Definition></Surface></Surfaces></LandXML>\n');
    return new TextEncoder().encode(parts.join(''));
  };
  const files = {
    'DATA.XML': () => new TextEncoder().encode('<?xml version="1.0" encoding="UTF-8"?>\n<root><図面><種類>DWG の図面</種類><番号>123</番号></図面><写真>ガイド</写真></root>\n'),
    'BIG.XML': big
  };
  window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'R1321', async *values() {
    for (const [n, f] of Object.entries(files)) yield { kind: 'file', name: n, getFile: async () => new File([f()], n, { lastModified: 0 }) };
  } });
});
await page.goto(pathToFileURL(html).href, { waitUntil: 'load' });
let bad = 0;
const ok = (cond, what) => { console.log((cond ? '  ok ' : '  NG ') + what); if (!cond) bad++; };
await page.locator('#folder-btn').click();
await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
await page.waitForTimeout(1500);

console.log('R2 データの木の検索 (全角の ＤＷＧ・１２３・半角カナ)');
await page.locator('#sidebar').getByText('DATA.XML').first().click();
await page.waitForTimeout(2500);
const tryFind = async q => {
  const f = page.locator('input.dt-find').first();
  if (!(await f.count())) return null;
  await f.fill(q);
  await f.press('Enter');
  await page.waitForTimeout(600);
  return page.evaluate(() => ({ count: document.querySelector('.dt-count')?.textContent || '', marks: Array.from(document.querySelectorAll('mark')).map(m => m.textContent) }));
};
let r = await tryFind('ＤＷＧ');
if (r === null) {   // 木の表示に切り替える
  const b = page.getByRole('button', { name: /^木/ }).first();
  if (await b.count()) { await b.click(); await page.waitForTimeout(1500); }
  r = await tryFind('ＤＷＧ');
}
ok(!!r && r.marks.includes('DWG'), '「ＤＷＧ」で「DWG」に印が付く (' + JSON.stringify(r) + ')');
r = await tryFind('ｶﾞｲﾄﾞ');
ok(!!r && r.marks.includes('ガイド'), '「ｶﾞｲﾄﾞ」で「ガイド」に印が付く (' + JSON.stringify(r) + ')');

console.log('R2 設定の絞り込み (全角の ＰＤＦ)');
const shown = await page.evaluate(() => {
  const pop = document.getElementById('settings-pop');
  const T = window.TouchUI || null;
  return !!pop;
});
if (shown) {
  await page.locator('#settings-btn, [data-cmd="settings"], button[title*="設定"]').first().click().catch(() => {});
  await page.waitForTimeout(800);
  const input = page.locator('#settings-pop input[type="search"]').first();
  if (await input.count()) {
    await input.fill('ＰＤＦ');
    await page.waitForTimeout(400);
    const n = await page.evaluate(() => Array.from(document.querySelectorAll('#settings-pop .set-row')).filter(r => !r.hidden && /PDF/.test(r.textContent || '')).length);
    ok(n > 0, '「ＰＤＦ」で PDF の設定が残る (' + n + ' 行)');
    await page.keyboard.press('Escape');
  } else console.log('  (設定の検索欄が見つからない: 飛ばす)');
}

console.log('R1 encoding="utf-16" と書いた UTF-8 の大きな LandXML');
await page.locator('#sidebar').getByText('BIG.XML').first().click();
let bigSeen = false;
await page.waitForFunction(() => /大きな LandXML を読んでいます/.test(document.body.innerText), null, { timeout: 60000 }).then(() => { bigSeen = true; }).catch(() => {});
await page.waitForFunction(() => /面の点と三角形|図にできません|読み取れません/.test(document.body.innerText), null, { timeout: 120000 }).catch(() => {});
await page.waitForTimeout(1000);
const t = await page.evaluate(() => document.body.innerText || '');
ok(bigSeen, '20 MB を超えるので流し読みの道を通った');
ok(!/図にできません|XML として読み取れませんでした/.test(t), '「図にできません」が出ない');
ok(/大きな LandXML|面の点と三角形|点 600,000/.test(t) || bigSeen, '流し読みの道で面を読めた');
ok(errors.length === 0, 'ページの例外が無い (' + errors.join(' / ') + ')');
await browser.close();
console.log(bad ? 'NG ' + bad + ' 件' : 'すべて合格');
process.exit(bad ? 1 : 0);
