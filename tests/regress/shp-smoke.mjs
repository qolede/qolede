// Shapefile の煙試験 (0.947): フォルダの .shp を開き、図形が描けること・属性の欄に座標系と .dbf の項目が出ること・
// 図形を押すとその地物の属性が出ること・.dbf を単独で開くと表になることを確かめる。
//   node tests/regress/shp-smoke.mjs <Qolede0NNN.html か dist/index.html> <.shp のあるフォルダ> [画面を撮るフォルダ]
//   見本は tests/unit/shp-make.ts で作れる。WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], dir = process.argv[3], shots = process.argv[4];
const names = fs.readdirSync(dir).filter(n => fs.statSync(path.join(dir, n)).isFile());
const data = Object.fromEntries(names.map(n => [n, fs.readFileSync(path.join(dir, n)).toString('base64')]));
const withSide = ext => names.filter(n => /\.shp$/i.test(n) && fs.existsSync(path.join(dir, n.replace(/\.shp$/i, ext))));
const shp = withSide('.dbf').find(n => withSide('.prj').includes(n)) || withSide('.dbf')[0];   // 地物を押す試験に使う (.dbf と .prj のあるものを先に)
const dbfs = names.filter(n => /\.dbf$/i.test(n));
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.exposeFunction('__qdRead', n => data[n]);
  await page.addInitScript(ns => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'SHP', async *values() {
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
  for (const n of names.filter(x => /\.shp$/i.test(x))) {
    await page.evaluate(x => window.EDelivViewer.jumpToFileName(x), n);
    await page.waitForFunction(x => { const r = window.currentCadRenderer; return r && r.doc && r.fileData && r.fileData.name === x && r.shpState; }, n, { timeout: 15000 });
    await page.waitForFunction(() => /Shapefile/.test(document.getElementById('overlay-attr').textContent), null, { timeout: 15000 });
    const info = await page.evaluate(() => ({ n: window.currentCadRenderer.drawableCount(), attr: document.getElementById('overlay-attr').textContent }));
    check(n + ': 図形を描く', info.n > 0, String(info.n));
    check(n + ': 属性の欄に Shapefile・関連ファイル', /Shapefile/.test(info.attr) && /関連ファイル/.test(info.attr));
    if (fs.existsSync(path.join(dir, n.replace(/\.shp$/i, '.prj')))) check(n + ': 座標系', /座標系\s*(平面直角座標系|経緯度|UTM)/.test(info.attr), (/座標系[^属]*/.exec(info.attr) || [''])[0].slice(0, 60));
  }
  // 地物を押す: 最初の図形の頂点の画面の位置を押す
  await page.evaluate(x => window.EDelivViewer.jumpToFileName(x), shp);
  await page.waitForFunction(x => { const r = window.currentCadRenderer; return r && r.fileData && r.fileData.name === x && r.shpState; }, shp, { timeout: 15000 });
  await page.evaluate(() => { const a = document.getElementById('overlay-attr'); if (!a.classList.contains('show')) document.getElementById('attr-toggle-btn').click(); });
  await page.waitForTimeout(500);
  if (shots) await page.screenshot({ path: path.join(shots, 'shp-1.png') });
  // 属性の欄などに隠れておらず、ほかの地物が近くに無い頂点を探す
  // 【修正】境を共有する面 (市町村の境など) の頂点を押すと、隣の地物が選ばれても正しい。前は最初の頂点を押して、隣が選ばれると NG にしていた。
  // 画面を CELL 画素のますに分け、線が通る地物を書き留めて、周りの 3 × 3 ますに 1 つの地物しか無く、ほかの面の中にも入らない頂点を選ぶ。
  // そういう頂点が無い見本では、これまでどおり最初に見つかった頂点を押す
  const at = await page.evaluate(() => {
    const CELL = 16, MANY = -2;
    const r = window.currentCadRenderer, b = r.canvas.getBoundingClientRect(), cells = new Map(), shapes = [];
    const key = (cx, cy) => cx * 100003 + cy;
    const mark = (x, y, k) => { const c = key(Math.floor(x / CELL), Math.floor(y / CELL)), o = cells.get(c); if (o === undefined) cells.set(c, k); else if (o !== k) cells.set(c, MANY); };
    for (const e of r.doc.entities()) {
      const k = Number(e.properties().handle), pts = (e.vertices ? e.vertices().map(v => v.point) : [e.pos]).map(p => r.toScreen(p.x, p.y));
      shapes.push({ k, pts });
      pts.forEach((p, i) => {
        const q = pts[i + 1] || p, n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / (CELL / 2)));
        for (let s = 0; s <= n; s++) mark(p[0] + (q[0] - p[0]) * s / n, p[1] + (q[1] - p[1]) * s / n, k);
      });
    }
    const alone = (p, k) => {
      const cx = Math.floor(p[0] / CELL), cy = Math.floor(p[1] / CELL);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { const o = cells.get(key(cx + dx, cy + dy)); if (o !== undefined && o !== k) return false; }
      return true;
    };
    const inside = (pts, [x, y]) => {
      let c = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) if ((pts[i][1] > y) !== (pts[j][1] > y) && x < (pts[j][0] - pts[i][0]) * (y - pts[i][1]) / (pts[j][1] - pts[i][1]) + pts[i][0]) c = !c;
      return c;
    };
    let first = null;
    for (const { k, pts } of shapes) {
      for (const p of pts) {
        const x = b.left + p[0], y = b.top + p[1], near = alone(p, k);
        if ((first && !near) || document.elementFromPoint(x, y) !== r.canvas) continue;
        first ||= { x, y, k, alone: false };
        if (near && !shapes.some(s => s.k !== k && inside(s.pts, p))) return { x, y, k, alone: true };
      }
    }
    return first;
  });
  check('押せる図形がある', !!at, at ? '地物 ' + (at.k + 1) + ' 番' + (at.alone ? '' : ' (近くにほかの地物もある)') : '');
  if (at) {
    await page.mouse.click(at.x, at.y);
    await page.waitForFunction(() => !!document.querySelector('#overlay-attr .shp-pick.attr-header'), null, { timeout: 5000 }).catch(() => {});
    const pick = await page.evaluate(() => [...document.querySelectorAll('#overlay-attr .shp-pick')].map(x => x.textContent.trim()));
    check('押した地物の属性が出る', pick.length > 1 && pick[0] === '地物 ' + (at.k + 1) + ' 番の属性', JSON.stringify(pick.slice(0, 4)));
    check('選んだ地物を強調', await page.evaluate(k => window.currentCadRenderer.shpState.sel === k, at.k));
  }
  if (shots) await page.screenshot({ path: path.join(shots, 'shp-2.png') });
  // ドラッグでは選び直さない
  await page.mouse.move(700, 450); await page.mouse.down(); await page.mouse.move(760, 480, { steps: 5 }); await page.mouse.up();
  check('ドラッグでは選び直さない', await page.evaluate(k => window.currentCadRenderer.shpState.sel === k, at ? at.k : -1));
  // .dbf を単独で開く
  for (const d of dbfs) {
    await page.evaluate(() => { document.getElementById('text-note').textContent = ''; });
    await page.evaluate(x => window.EDelivViewer.jumpToFileName(x), d);
    await page.waitForFunction(() => /dBASE の表 \(\.dbf\) を表に/.test(document.getElementById('text-note').textContent), null, { timeout: 10000 }).catch(() => {});
    const t = await page.evaluate(() => ({ rows: document.querySelectorAll('#view-office table tr, #view-md table tr, #view-text table tr').length, note: document.getElementById('text-note').textContent.slice(0, 90) }));
    check(d + ': 表になる', t.rows > 1 && !!t.note, JSON.stringify(t));
    if (shots && d === dbfs[0]) await page.screenshot({ path: path.join(shots, 'dbf-1.png') });
  }
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて通りました');
process.exit(errors.length ? 1 : 0);
