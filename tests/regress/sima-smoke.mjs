// SIMA の煙試験 (0.956): フォルダの .sim を開き、図が描けること・属性の欄に SIMA の行が出ること・
// 点と画地を押すとその中身が出ること・座標のある SIMA から地図を開き、系を選ぶと重なることを確かめる。
//   node tests/regress/sima-smoke.mjs <Qolede0NNN.html か dist/index.html> <.sim のあるフォルダ> [画面を撮るフォルダ]
//   WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], dir = process.argv[3], shots = process.argv[4];
const names = fs.readdirSync(dir).filter(n => fs.statSync(path.join(dir, n)).isFile());
const data = Object.fromEntries(names.map(n => [n, fs.readFileSync(path.join(dir, n)).toString('base64')]));
const sims = names.filter(n => /\.sima?$/i.test(n));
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
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'SIMA', async *values() {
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
    await page.waitForFunction(x => { const r = window.currentCadRenderer; return r && r.doc && r.fileData && r.fileData.name === x && r.simaState; }, n, { timeout: 15000 });
    await page.waitForFunction(() => /SIMA/.test(document.getElementById('overlay-attr').textContent), null, { timeout: 15000 });
  };
  let i = 0;
  for (const n of sims) {
    await open(n);
    const info = await page.evaluate(() => ({ n: window.currentCadRenderer.drawableCount(), attr: document.getElementById('overlay-attr').textContent, m: window.currentCadRenderer.simaState.meta }));
    check(n + ': 図を描く', info.n > 0, String(info.n) + ' (点 ' + info.m.points.length + '・画地 ' + info.m.parcels.length + '・縦断 ' + info.m.profile.length + '・横断 ' + info.m.sections.length + ')');
    check(n + ': 属性の欄に SIMA', /SIMA/.test(info.attr));
    await page.evaluate(() => { const a = document.getElementById('overlay-attr'); if (!a.classList.contains('show')) document.getElementById('attr-toggle-btn').click(); });
    await page.waitForTimeout(300);
    await shot(page, 'sima-' + (++i) + '.png');
  }
  // 点と画地を押す (画地のある最初のファイル)
  const withParcel = [];
  for (const n of sims) { await open(n); if (await page.evaluate(() => window.currentCadRenderer.simaState.meta.parcels.length > 0)) { withParcel.push(n); break; } }
  if (withParcel.length) {
    const find = kind => page.evaluate(kind => {
      const r = window.currentCadRenderer, b = r.canvas.getBoundingClientRect(), m = r.simaState.meta;
      const cand = kind === 'P' ? m.points.map((p, k) => [p.y, p.x, k]) :
        m.parcels.map((pc, k) => { if (pc.refs.length < 3) return null; let x = 0, y = 0; for (const i of pc.refs) { x += m.points[i].y; y += m.points[i].x; } return [x / pc.refs.length, y / pc.refs.length, k]; }).filter(Boolean);
      for (const [x, y, k] of cand) {
        const s = r.toScreen(x, y), cx = b.left + s[0], cy = b.top + s[1];
        if (document.elementFromPoint(cx, cy) === r.canvas) return { x: cx, y: cy, k };
      }
      return null;
    }, kind);
    const p = await find('P');
    check('押せる点がある', !!p);
    if (p) {
      await page.mouse.click(p.x, p.y);
      await page.waitForFunction(() => !!document.querySelector('#overlay-attr .sima-pick.attr-header'), null, { timeout: 5000 }).catch(() => {});
      const t = await page.evaluate(() => [...document.querySelectorAll('#overlay-attr .sima-pick')].map(x => x.textContent.trim()));
      check('押した点の中身が出る', t.length > 3 && /^点 /.test(t[0]) && t.some(x => /^X \(北\)/.test(x)), JSON.stringify(t.slice(0, 5)));
      await shot(page, 'sima-point.png');
    }
    const g = await find('D');
    if (g) {
      await page.mouse.click(g.x, g.y);
      await page.waitForTimeout(300);
      const t = await page.evaluate(() => [...document.querySelectorAll('#overlay-attr .sima-pick')].map(x => x.textContent.trim()));
      // 重心の近くに点があれば点になることがある (画地か点のどちらか)
      check('押した画地 (か点) の中身が出る', t.length > 1 && /^(画地|点) /.test(t[0]), JSON.stringify(t.slice(0, 4)));
      await shot(page, 'sima-parcel.png');
    }
    // ドラッグでは選び直さない
    const before = await page.evaluate(() => window.currentCadRenderer.simaState.sel);
    await page.mouse.move(700, 450); await page.mouse.down(); await page.mouse.move(760, 480, { steps: 5 }); await page.mouse.up();
    check('ドラッグでは選び直さない', await page.evaluate(s => window.currentCadRenderer.simaState.sel === s, before));
    // 地図に重ねる (背景の地図は読めないが、点と画地は描く)
    await page.keyboard.press('g');
    await page.waitForFunction(() => document.querySelector('#view-geo .go-list .go-item'), null, { timeout: 10000 }).catch(() => {});
    const sel = page.locator('#view-geo .gm-bar select');
    if (await sel.count()) {
      await sel.selectOption('9');
      await page.waitForTimeout(1500);
      const st = await page.evaluate(() => [...document.querySelectorAll('#view-geo .go-item')].map(x => x.textContent));
      const drawn = await page.evaluate(() => document.querySelectorAll('#view-geo .go-item .go-zoom').length);   // 描けたものには ⌖ が付く (図形はキャンバスに描くので数えられない)
      check('地図に SIMA を重ねる (第 9 系を選ぶ)', drawn > 0 && st.some(x => /\.sim/i.test(x)), drawn + ' 個 ' + JSON.stringify(st.slice(0, 4)));
      await shot(page, 'sima-map.png');
    } else check('地図を開く', false);
    await page.keyboard.press('Escape');
  }
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて通りました');
process.exit(errors.length ? 1 : 0);
