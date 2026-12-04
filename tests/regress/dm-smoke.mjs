// DM (数値地形図データ) の煙試験 (0.957): フォルダの .dm を開き、図が描けること・属性の欄に図郭と分類コードが出ること・
// 要素を押すとその属性が出ること・地図を開くと同じフォルダの DM が重なることを確かめる。
//   node tests/regress/dm-smoke.mjs <Qolede0NNN.html か dist/Qolede.html> <.dm のあるフォルダ> [画面を撮るフォルダ]
//   WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)
//   見本 (dm-sample.mjs で作れる。手元の実物の DM はリポジトリに入れない)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], dir = process.argv[3], shots = process.argv[4];
const names = fs.readdirSync(dir).filter(n => fs.statSync(path.join(dir, n)).isFile());
const data = Object.fromEntries(names.map(n => [n, fs.readFileSync(path.join(dir, n)).toString('base64')]));
const dms = names.filter(n => /\.dm$/i.test(n));
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
const shot = async (page, n) => { if (shots) await page.screenshot({ path: path.join(shots, n) }); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.exposeFunction('__qdRead', n => data[n]);
  await page.addInitScript(ns => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'DM', async *values() {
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
  const open = async n => {
    await page.evaluate(x => window.EDelivViewer.jumpToFileName(x), n);
    await page.waitForFunction(x => { const r = window.currentCadRenderer; return r && r.doc && r.fileData && r.fileData.name === x && r.dmState; }, n, { timeout: 30000 });
    await page.waitForFunction(() => /DM \(数値地形図データ\)/.test(document.getElementById('overlay-attr').textContent), null, { timeout: 15000 });
  };
  let i = 0;
  for (const n of dms) {
    await open(n);
    const info = await page.evaluate(() => ({ n: window.currentCadRenderer.drawableCount(), attr: document.getElementById('overlay-attr').textContent, m: window.currentCadRenderer.dmState.meta }));
    check(n + ': 図を描く', info.n > 0, String(info.n) + ' (要素 ' + info.m.elems.length + '・図郭 ' + info.m.sheets.length + '・系 ' + info.m.zone + ')');
    check(n + ': 属性の欄に図郭', /図郭 /.test(info.attr) && /分類コード/.test(info.attr));
    await page.evaluate(() => { const a = document.getElementById('overlay-attr'); if (!a.classList.contains('show')) document.getElementById('attr-toggle-btn').click(); });
    await page.waitForTimeout(300);
    await shot(page, 'dm-' + (++i) + '.png');
  }
  // 要素を押す (最初のファイル。線の頂点の上を押す)
  if (dms.length) {
    await open(dms[0]);
    const p = await page.evaluate(() => {
      const r = window.currentCadRenderer, b = r.canvas.getBoundingClientRect();
      for (const e of r.doc.entities()) {
        const k = Number(e.properties().handle);
        if (!(k >= 0) || !e.vertices) continue;
        const v = e.vertices()[0].point, s = r.toScreen(v.x, v.y), cx = b.left + s[0], cy = b.top + s[1];
        if (document.elementFromPoint(cx, cy) === r.canvas) return { x: cx, y: cy };
      }
      return null;
    });
    check('押せる要素がある', !!p);
    if (p) {
      await page.mouse.click(p.x, p.y);
      await page.waitForFunction(() => !!document.querySelector('#overlay-attr .dm-pick.attr-header'), null, { timeout: 5000 }).catch(() => {});
      const t = await page.evaluate(() => [...document.querySelectorAll('#overlay-attr .dm-pick')].map(x => x.textContent.trim()));
      check('押した要素の属性が出る', t.length > 3 && /^要素 /.test(t[0]) && t.some(x => /^分類コード/.test(x)), JSON.stringify(t.slice(0, 5)));
      await shot(page, 'dm-pick.png');
    }
    // 地図に重ねる (背景の地図は読めないが、要素は描く)
    await page.keyboard.press('g');
    await page.waitForFunction(() => document.querySelector('#view-geo .go-list .go-item .go-zoom'), null, { timeout: 20000 }).catch(() => {});
    const sel = page.locator('#view-geo .gm-bar select');
    if (await sel.count()) {
      if (await page.evaluate(() => !document.querySelector('#view-geo .go-zoom'))) { await sel.selectOption('9'); await page.waitForTimeout(1500); }
      const st = await page.evaluate(() => [...document.querySelectorAll('#view-geo .go-item')].map(x => x.textContent));
      const drawn = await page.evaluate(() => document.querySelectorAll('#view-geo .go-item .go-zoom').length);
      check('地図に DM を重ねる', drawn > 0 && st.some(x => /\.dm/i.test(x)), drawn + ' 個 ' + JSON.stringify(st.slice(0, 6)));
      await page.evaluate(() => { const b = [...document.querySelectorAll('#view-geo .gm-bar button')].find(x => x.textContent === '全体'); if (b) b.click(); });
      await page.waitForTimeout(800);
      await shot(page, 'dm-map.png');
    } else check('地図を開く', false);
    await page.keyboard.press('Escape');
  }
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて通りました');
process.exit(errors.length ? 1 : 0);
