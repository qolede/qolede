// 2 つの版の HTML で、同じ操作をしたときの全要素の計算後のスタイル (getComputedStyle と ::before・::after) を比べる。
// CSS を整理したときに、見た目が 1 つも変わっていないことを確かめるための試験 (0.301 で作った)。
//   node tests/regress/styles-compare.mjs <前の版の HTML> <新しい版の HTML>
// 違いがあれば、場面・要素・プロパティごとに出す。版番号の文字は違って当然なので、#app-version などの中身の文字は見ない。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const base = process.env.QD_BASE || path.resolve(here, '../../..');
const [oldHtml, newHtml] = process.argv.slice(2).map(p => path.resolve(p));
const fx = (f) => path.resolve(base, f);
// 場面: [名前, 幅, 開くファイル (無ければ起動画面), 開いた後に開くファイル名, 追加の操作, 【追加 0.1243】{ theme: 'white' か 'black', touch: 指の操作 (pointer: coarse) }]
const SCENES = [
  ['起動画面', 1280, null],
  ['起動画面 (狭い)', 390, null],
  ['写真の一覧', 1280, ['PHOTO/P0000001.JPG', 'PHOTO/P0000002.JPG', 'PHOTO/P0000003.JPG']],
  ['写真', 1280, ['PHOTO/P0000001.JPG', 'PHOTO/P0000002.JPG'], 'P0000001.JPG'],
  ['図面', 1280, ['電子成果品CADsample/@2Dxf.dxf'], '@2Dxf.dxf'],
  ['Excel', 1280, ['20251123_template_工事写真台帳.xlsx'], '20251123_template_工事写真台帳.xlsx'],
  ['Markdown', 1280, ['Qolede配布方法の検討.md'], 'Qolede配布方法の検討.md'],
  ['テキスト', 1280, ['ISO-10303-21.txt'], 'ISO-10303-21.txt'],
  ['PDF', 1280, ['DynaCADViewer/DynaCADViewerInstall.pdf'], 'DynaCADViewerInstall.pdf'],
  ['一太郎', 1280, ['../一太郎文書ファイル解析/sample/〇〇〇〇〇〇〇〇〇〇〇〇〇〇〇〇〇〇.jtd'], '〇〇〇〇〇〇〇〇〇〇〇〇〇〇〇〇〇〇.jtd'],
  ['写真 (狭い)', 390, ['PHOTO/P0000001.JPG', 'PHOTO/P0000002.JPG'], 'P0000001.JPG'],
  ['設定を開く', 1280, ['PHOTO/P0000001.JPG'], 'P0000001.JPG', '#tb-settings'],
  ['信憑性確認', 1280, ['PHOTO/P0000001.JPG'], null, '#tb-auth'],
  // 【追加 0.1243】CSS をカスケードレイヤー・light-dark() にしたとき、黒い表示 (headless の既定はシステムの色 = 白) と指の操作 (@media (pointer: coarse)) の場面も比べる
  ['写真 (黒)', 1280, ['PHOTO/P0000001.JPG', 'PHOTO/P0000002.JPG'], 'P0000001.JPG', null, { theme: 'black' }],
  ['図面 (黒)', 1280, ['電子成果品CADsample/@2Dxf.dxf'], '@2Dxf.dxf', null, { theme: 'black' }],
  ['設定を開く (黒)', 1280, ['PHOTO/P0000001.JPG'], 'P0000001.JPG', '#tb-settings', { theme: 'black' }],
  ['写真 (指)', 1280, ['PHOTO/P0000001.JPG', 'PHOTO/P0000002.JPG'], 'P0000001.JPG', null, { touch: true }],
  ['写真 (指・狭い)', 390, ['PHOTO/P0000001.JPG', 'PHOTO/P0000002.JPG'], 'P0000001.JPG', null, { touch: true }],
  ['写真の一覧 (黒・指)', 1280, ['PHOTO/P0000001.JPG', 'PHOTO/P0000002.JPG', 'PHOTO/P0000003.JPG'], null, null, { theme: 'black', touch: true }],
];

async function capture(browser, html, scene) {
  const [, width, files, open, click, opt = {}] = scene;
  const ctx = await browser.newContext({ viewport: { width, height: 800 }, reducedMotion: 'reduce', locale: 'ja-JP', timezoneId: 'Asia/Tokyo', hasTouch: !!opt.touch });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  const data = (files || []).map(f => fs.readFileSync(fx(f)).toString('base64'));
  const names = (files || []).map(f => path.basename(f));
  await page.exposeFunction('__qdRead', i => data[i]);
  await page.addInitScript((names) => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'STYLE', async *values() {
      for (let i = 0; i < names.length; i++) yield { kind: 'file', name: names[i], getFile: async () => {
        const b = atob(await window.__qdRead(i)), u = new Uint8Array(b.length);
        for (let k = 0; k < b.length; k++) u[k] = b.charCodeAt(k);
        return new File([u], names[i], { lastModified: 0 });
      } };
    } });
  }, names);
  await page.goto(pathToFileURL(html).href, { waitUntil: 'load' });
  if (files) {
    await page.locator('#folder-btn').click();
    await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
    if (open) { await page.waitForTimeout(400); await page.evaluate(n => { window.EDelivViewer.jumpToFileName(n); }, open); }
  }
  await page.waitForTimeout(2500);
  // 【追加 0.1243】表示の色 (⚙ の白・黒) は ViewTheme が body の data-theme に書く。同じことをする
  if (opt.theme) { await page.evaluate(t => document.body.setAttribute('data-theme', t), opt.theme); await page.waitForTimeout(300); }
  if (click) { await page.locator(click).first().click({ timeout: 3000 }).catch(() => {}); await page.waitForTimeout(800); }
  const map = await page.evaluate(() => {
    const out = {};
    const pathOf = (el) => {
      const parts = [];
      for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
        let s = e.tagName.toLowerCase();
        // 【変更 0.1245】id のある要素は id だけで呼ぶ (div を dialog・header などにしても同じ要素として比べる)
        if (e.id) { parts.unshift('#' + e.id); break; }
        const sib = e.parentElement ? [...e.parentElement.children].filter(x => x.tagName === e.tagName) : [];
        if (sib.length > 1) s += ':' + (sib.indexOf(e) + 1);
        parts.unshift(s);
      }
      return parts.join('>');
    };
    const dump = (cs) => { const o = {}; for (let i = 0; i < cs.length; i++) { const p = cs[i]; o[p] = cs.getPropertyValue(p); } return o; };
    for (const el of document.querySelectorAll('*')) {
      const k = pathOf(el);
      out[k] = dump(getComputedStyle(el));
      for (const ps of ['::before', '::after']) {
        const c = getComputedStyle(el, ps);
        if (c.content && c.content !== 'none' && c.content !== 'normal') out[k + ps] = dump(c);
      }
    }
    return out;
  });
  await ctx.close();
  return map;
}

const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
let total = 0;
try {
  // 【追加 0.1243】QD_SCENE (正規表現) で場面を絞れる (例: QD_SCENE=黒)
  const only = process.env.QD_SCENE ? new RegExp(process.env.QD_SCENE) : null;
  for (const scene of SCENES.filter(s => !only || only.test(s[0]))) {
    const a = await capture(browser, oldHtml, scene), b = await capture(browser, newHtml, scene);
    const diffs = [];
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (!a[k] || !b[k]) { diffs.push(`${k}: ${a[k] ? '新しい版に無い' : '前の版に無い'}`); continue; }
      for (const p of new Set([...Object.keys(a[k]), ...Object.keys(b[k])]))
        if (a[k][p] !== b[k][p]) diffs.push(`${k} { ${p}: ${a[k][p]} → ${b[k][p]} }`);
    }
    // 版番号の欄は、文字の幅の分だけ大きさが違って当然
    const real = diffs.filter(d => !/#app-version|#qd-footer-ver|#qd-version/.test(d));
    console.log(`${scene[0]}: 要素 ${Object.keys(b).length}、違い ${real.length}` + (diffs.length !== real.length ? ` (版番号の欄 ${diffs.length - real.length} は除く)` : ''));
    for (const d of real.slice(0, Number(process.env.QD_SHOW || 15))) console.log('   ' + d);
    total += real.length;
  }
} finally { await browser.close(); }
console.log(total ? `違い 合わせて ${total}` : '違いなし');
process.exit(0);
