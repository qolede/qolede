// 【追加 0.802】画像をブラウザに任せるか自前で出すか (formats/image/native-img・formats/image/image-entry) の煙試験。
//   node tests/regress/native-img-smoke.mjs <Qolede0NNN.html か dist/index.html> [msedge|webkit|chromium]
// 見本 (JPEG XL・JPEG XR・JPEG 2000・TIFF (1 ページと多ページ)・HEIC・AVIF) を開いて、
//   ・主表示に何かが出る (<img> か窓描きか、出せない理由) こと、属性の欄の「表示」(ブラウザ / 自前) を書き出す。
//   ・設定の「このブラウザの対応を確かめる」で、形式ごとの判定の結果 (対応・非対応) を書き出す。
//   ・設定「画像は常に自前で表示する」をオンにすると、JPEG XL・TIFF などが自前で出ること。
//   ・多ページの TIFF は、判定が対応でも自前で出ること。
// 判定の結果はブラウザによって違うので、結果は書き出すだけにして、上の決まりごとだけを確かめる。
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, webkit } from 'playwright-core';

const html = process.argv[2], which = process.argv[3] || 'msedge';
const fx = path.join(import.meta.dirname, '..', 'fixtures');
const rd = (...p) => fs.readFileSync(path.join(fx, ...p));
const files = [
  ['a.jxl', rd('jxl-jxr', 'lossless.jxl')],
  ['b.jxr', rd('native-img', 'sample.jxr')],
  ['c.jp2', rd('native-img', 'lossless.jp2')],
  ['d.tif', rd('native-img', 'sample.tif')],
  ['e-pages3.tif', rd('tiff-pdf', 'g4-pages3.tif')],
  ['f.heic', rd('native-img', 'sample.heic')],
  ['g.avif', rd('native-img', 'sample.avif')],
];
const names = files.map(f => f[0]);
let ng = 0;
const check = (label, ok, detail = '') => { console.log((ok ? '  ok  ' : '  NG  ') + label + (detail ? '  ' + detail : '')); if (!ok) ng++; };
let browser;
try {
  browser = which === 'webkit' ? await webkit.launch({ headless: true })
    : await chromium.launch(process.env.QD_BROWSER && which === 'msedge' ? { executablePath: process.env.QD_BROWSER, headless: true } : which === 'chromium' ? { headless: true } : { channel: which, headless: true });
} catch (e) {
  console.log('ブラウザ ' + which + ' を起動できない: ' + String(e.message || e).split('\n')[0]);
  process.exit(2);
}
console.log('ブラウザ: ' + which + ' ' + browser.version());
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.exposeFunction('__qdRead', i => files[i][1].toString('base64'));
  await page.addInitScript(names => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'IMG', async *values() {
      for (let i = 0; i < names.length; i++) yield { kind: 'file', name: names[i], getFile: async () => {
        const b = atob(await window.__qdRead(i)), u = new Uint8Array(b.length);
        for (let k = 0; k < b.length; k++) u[k] = b.charCodeAt(k);
        return new File([u], names[i], { lastModified: 0 });
      } };
    } });
  }, names);
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });

  // 開いて、何かが出るまで待ち、属性の欄の「表示」と出たものを返す
  const open = async n => {
    await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), n);
    await page.waitForFunction(() => {
      const u = document.getElementById('view-unsupported'), im = document.getElementById('view-image');
      const shown = el => el && getComputedStyle(el).display !== 'none';
      return (shown(u) && document.getElementById('unsupported-main').textContent) || (shown(im) && im.complete && im.naturalWidth > 0) ||
        !!document.querySelector('#view-pdf canvas');
    }, null, { timeout: 60000 });
    await page.waitForFunction(() => /ファイル属性/.test(document.getElementById('overlay-attr').textContent), null, { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(300);
    return page.evaluate(() => {
      const u = document.getElementById('view-unsupported'), im = document.getElementById('view-image');
      const rows = Array.from(document.querySelectorAll('#overlay-attr .attr-row'));
      const row = rows.find(r => /^表示/.test((r.firstElementChild && r.firstElementChild.textContent) || ''));
      const route = row ? row.textContent.replace(/^表示/, '').trim() : '(なし)';
      if (getComputedStyle(u).display !== 'none') return { route, what: '案内: ' + document.getElementById('unsupported-main').textContent.slice(0, 80) };
      if (document.querySelector('#view-pdf canvas') && getComputedStyle(document.getElementById('view-pdf')).display !== 'none') return { route, what: '窓描き' };
      return { route, what: '<img> ' + im.naturalWidth + '×' + im.naturalHeight + ' ' + im.src.slice(0, 5) };
    });
  };
  const result = {};
  for (const n of names) {
    const r = await open(n);
    result[n] = r;
    console.log('    ' + n.padEnd(14) + ' 表示: ' + r.route + '  /  ' + r.what);
  }
  // 判定の一覧 (設定を開いて「対応を確かめる」)
  await page.locator('#tb-settings').click();
  // 【修正】「画像の表示」は 0.979 から「詳しい設定」に畳まれている。人と同じく、見出しを押して開いてから使う
  const fold = page.locator('.set-sec.is-folded', { has: page.locator('#set-img-probe-run') }).locator('.set-sec-fold');
  if (await fold.count()) await fold.click();
  await page.locator('#set-img-probe-run').click();
  await page.waitForFunction(() => document.querySelectorAll('#set-img-probe [data-state="未判定"]').length === 0, null, { timeout: 30000 });
  const probe = await page.evaluate(() => Array.from(document.querySelectorAll('#set-img-probe .set-img-probe-row')).map(r => ({ text: r.textContent, why: r.title, fmt: r.dataset.fmt, state: r.dataset.state })));
  console.log('  判定の一覧:');
  for (const p of probe) console.log('    ' + p.text + (p.why ? '  (' + p.why + ')' : ''));
  const st = Object.fromEntries(probe.map(p => [p.fmt, p.state]));
  // 決まりごと
  for (const [n, fmt] of [['a.jxl', 'jxl'], ['b.jxr', 'jxr'], ['c.jp2', 'jp2'], ['d.tif', 'tiff']]) {
    const want = st[fmt] === '対応' ? 'ブラウザ' : '自前';
    check(n + ' は判定 (' + st[fmt] + ') どおり ' + want + ' で出る', result[n].route.startsWith(want) && !/案内/.test(result[n].what), result[n].route);
  }
  check('多ページの TIFF は自前で出る', result['e-pages3.tif'].route.startsWith('自前'), result['e-pages3.tif'].route);
  for (const [n, fmt] of [['f.heic', 'heic'], ['g.avif', 'avif']]) {
    const ok = st[fmt] === '対応' ? /<img>/.test(result[n].what) : /表示できません/.test(result[n].what);
    check(n + ' (判定 ' + st[fmt] + ') は、対応なら <img>、非対応なら理由を出す', ok, result[n].what);
  }
  // 設定オン: 全部自前
  await page.locator('#set-img-self').check();
  await page.keyboard.press('Escape');
  const stored = await page.evaluate(() => localStorage.getItem('edeliv-viewer-img-self'));
  check('設定は localStorage に保存される', stored === '1', String(stored));
  for (const n of ['b.jxr', 'a.jxl', 'd.tif']) {
    const r = await open(n);
    check('設定オンで ' + n + ' は自前', r.route.startsWith('自前') && !/案内/.test(r.what), r.route + ' / ' + r.what);
  }
  await page.evaluate(() => localStorage.removeItem('edeliv-viewer-img-self'));
} finally {
  await browser.close();
}
console.log(ng ? 'NG ' + ng + ' 件' : 'エラーなし');
process.exit(ng ? 1 : 0);
