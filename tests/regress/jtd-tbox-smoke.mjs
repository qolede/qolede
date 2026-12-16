// 一太郎の文字枠の煙試験 (0.1020): フォルダの一太郎文書を開き、用紙に文字枠 (.jtd-tbox) が置けることを確かめる。
//   node tests/regress/jtd-tbox-smoke.mjs <Qolede0NNN.html か dist/index.html> <一太郎文書のあるフォルダ> [画面を撮るフォルダ]
//   WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)。文字枠の無い文書は数えるだけ。用紙ごとに枠の数と最初の枠の位置 (mm) を出し、枠のいちばん多い用紙を撮る。QD_WAIT に組み終わりを待つミリ秒 (既定 1500。大きな文書は 8000 ほど)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], dir = process.argv[3], shots = process.argv[4];
const names = fs.readdirSync(dir).filter(n => /\.(jtd|jtt|jtdc|jttc)$/i.test(n));
const data = Object.fromEntries(names.map(n => [n, fs.readFileSync(path.join(dir, n)).toString('base64')]));
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: +(process.env.QD_VH || 1000) }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.exposeFunction('__qdRead', n => data[n]);
  await page.addInitScript(ns => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'JTD', async *values() {
      for (const n of ns) yield { kind: 'file', name: n, getFile: async () => {
        const b = atob(await window.__qdRead(n)), u = new Uint8Array(b.length);
        for (let k = 0; k < b.length; k++) u[k] = b.charCodeAt(k);
        return new File([u], n, { lastModified: 0 });
      } };
    } });
  }, names);
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  let i = 0;
  for (const n of names) {
    await page.evaluate(x => window.EDelivViewer.jumpToFileName(x), n);
    await page.waitForFunction(() => document.querySelectorAll('.jtd-page').length > 0, null, { timeout: 30000 });
    await page.waitForTimeout(+(process.env.QD_WAIT || 1500));
    const info = await page.evaluate(() => {
      const pgs = [...document.querySelectorAll('.jtd-page')];
      const mm = 96 / 25.4;
      const per = pgs.map(pg => {
        const b = pg.getBoundingClientRect(), z = b.width / pg.offsetWidth;   // 表示の倍率を戻す
        return [...pg.querySelectorAll('.jtd-tbox')].map(d => { const a = d.getBoundingClientRect(); return [(a.left - b.left) / z / mm, (a.top - b.top) / z / mm, a.width / z / mm, a.height / z / mm].map(v => Math.round(v * 10) / 10).join(',') + ' ' + d.textContent.trim().slice(0, 12); });
      });
      const list = pgs.filter(pg => [...pg.querySelectorAll('.jtd-sec')].some(e => e.textContent.trim() === '枠の中の文字')).length;   // 【変更 0.5301】見出しから「(配置は再現していません)」を外した
      const rest = [...document.querySelectorAll('.jtd-page .jtd-box')].map(e => e.textContent.trim()).filter(t => /^枠 /.test(t)).length;
      // 【追加 0.1021】セルの網掛け・均等割付・色付きの罫線の数 (用紙ごと)
      const cells = pgs.map(pg => [pg.querySelectorAll('td[style*="background"]').length, pg.querySelectorAll('.jtd-fit, .jtd-dist').length, [...pg.querySelectorAll('.jtd-rules path[stroke]')].filter(e => !/^#888/.test(e.getAttribute('stroke'))).length]);
      const wraps = pgs.map(pg => pg.querySelectorAll('.jtd-wrap').length);   // 【追加 0.1022】回り込みの浮き
      const figs = pgs.map(pg => pg.querySelectorAll('img.jtd-fvec').length);   // 【追加 0.1023】用紙に置いた図形
      const figList = [...document.querySelectorAll('.jtd-page .jtd-box')].filter(e => /^図形 /.test(e.textContent.trim())).length;
      return { pages: pgs.length, per, list, rest: rest + ' 個の枠が一覧', cells, wraps, figs, figList };
    });
    const total = info.per.reduce((s, x) => s + x.length, 0);
    const sum = k => info.cells.reduce((s, x) => s + x[k], 0);
    console.log('   図形 ' + info.figs.reduce((a, b) => a + b, 0) + ' 個を用紙に、' + info.figList + ' 個を一覧に' + (process.env.QD_VERBOSE ? ' ' + JSON.stringify(info.figs.map((n, k) => [k + 1, n]).filter(x => x[1])) : ''));
    console.log('   回り込み ' + info.wraps.reduce((a, b) => a + b, 0) + (process.env.QD_VERBOSE ? ' ' + JSON.stringify(info.wraps.map((n, k) => [k + 1, n]).filter(x => x[1])) : ''));
    console.log('   網掛けのセル ' + sum(0) + '、均等割付 ' + sum(1) + '、色付きの罫線 ' + sum(2) + (process.env.QD_VERBOSE ? ' ' + JSON.stringify(info.cells.map((x, k) => [k + 1, ...x]).filter(x => x[1] + x[2] + x[3])) : ''));
    check(n + ': 用紙', info.pages > 0, info.pages + ' 枚、文字枠 ' + total + ' 個' + (info.list ? ' (後ろに枠の一覧あり)' : '') + ' ' + JSON.stringify(info.rest));
    // 重なり: 小さいほうの面積の 2 割〜95% が重なる枠の組の数 (文字の重なりの目安。入れ子は除く)
    let over = 0;
    info.per.forEach((x, k) => {
      const r = x.map(t => t.split(' ')[0].split(',').map(Number));
      for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) {
        const [a, b] = [r[i], r[j]], w = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]), hh = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]);
        const small = Math.min(a[2] * a[3], b[2] * b[3]);
        if (w > 0 && hh > 0 && w * hh > 0.2 * small && w * hh < 0.95 * small) over++;   // 入れ子 (小さいほうがほぼ収まる) は数えない
      }
      if (x.length && process.env.QD_VERBOSE) console.log('   p' + (k + 1) + ' (' + x.length + '): ' + x.slice(0, 6).join(' | '));
    });
    console.log('   重なる枠の組 ' + over);
    if (shots) {
      const at = process.env.QD_PAGE ? +process.env.QD_PAGE - 1 : process.env.QD_FIGS ? info.figs.reduce((best, n, k) => (n > info.figs[best] ? k : best), 0) : process.env.QD_WRAPS ? info.wraps.reduce((best, n, k) => (n > info.wraps[best] ? k : best), 0) : process.env.QD_CELLS ? info.cells.reduce((best, x, k) => (x[0] + x[1] > info.cells[best][0] + info.cells[best][1] ? k : best), 0) : info.per.reduce((best, x, k) => (x.length > info.per[best].length ? k : best), 0);
      const pg = page.locator('.jtd-page').nth(Math.min(at, info.pages - 1));
      await pg.scrollIntoViewIfNeeded();
      await pg.screenshot({ path: path.join(shots, n.replace(/\.[^.]+$/, '') + '-p' + (at + 1) + '.png') });
    }
  }
} finally {
  await browser.close();
}
if (errors.length) { console.log('NG ' + errors.length + ' 件'); process.exit(1); }
console.log('すべて ok');
