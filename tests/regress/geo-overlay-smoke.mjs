// 写真地図・シェープファイルを地図に重ねる煙試験 (0.955): GeoTIFF・ワールドファイル付きの写真・.shp を開くと操作盤に「地図」が出ること、
// 地図を開くと同じフォルダの写真と .shp が重なること、地物を押すと .dbf の行が出ること、閉じると元の表示に戻ることを確かめる。
//   node tests/regress/geo-overlay-smoke.mjs <Qolede0NNN.html か dist/index.html> <見本のフォルダ> [画面を撮るフォルダ]
//   見本は python3 tests/regress/geo-overlay-sample.py <フォルダ> で作る。WEB ブラウザは Edge (QD_BROWSER で別のものを使える)。
//   QD_ONLINE=1 なら背景の地図 (国土地理院) を読む (既定は読まない)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], dir = process.argv[3], shots = process.argv[4];
const names = fs.readdirSync(dir).filter(n => fs.statSync(path.join(dir, n)).isFile());
const data = Object.fromEntries(names.map(n => [n, fs.readFileSync(path.join(dir, n)).toString('base64')]));
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP', deviceScaleFactor: shots ? 2 : 1 });
  await ctx.route(/^https?:/, r => (process.env.QD_ONLINE && /cyberjapandata\.gsi\.go\.jp/.test(r.request().url()) ? r.continue() : r.abort()));
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.exposeFunction('__qdRead', n => data[n]);
  await page.addInitScript(ns => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'MAP', async *values() {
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
  const dockShown = () => page.evaluate(() => { const g = document.getElementById('dock-geo'); return !!g && !g.hidden && g.offsetParent !== null; });
  // 「地図」が出るもの・出ないもの
  for (const n of names) {
    await page.evaluate(x => window.EDelivViewer.jumpToFileName(x), n);
    await page.waitForFunction(x => { const s = window.EDelivViewer.state; return s.files[s.currentIndex] && s.files[s.currentIndex].name === x; }, n, { timeout: 15000 });
    await page.waitForTimeout(700);
    const want = /\.(tif|shp|jpg|jgw)$/i.test(n);
    check(n + ': 「地図」が' + (want ? '出る' : '出ない'), (await dockShown()) === want);
  }
  // GeoTIFF から開く
  const first = names.find(n => /\.tif$/i.test(n));
  await page.evaluate(x => window.EDelivViewer.jumpToFileName(x), first);
  await page.waitForFunction(() => window.EDelivViewer.geo.offered, null, { timeout: 15000 });
  await page.waitForTimeout(800);
  await page.click('#tb-geo-map');
  await page.waitForFunction(() => { const g = window.EDelivViewer.geo; return g.isOpen && g.items.length && g.items.every(i => !i.on || i.layer || i.warn); }, null, { timeout: 30000 });
  await page.waitForTimeout(800);
  const st = await page.evaluate(() => {
    const g = window.EDelivViewer.geo;
    return { items: g.items.map(i => ({ n: i.rec.name, kind: i.kind, drawn: !!i.layer, state: i.state, crs: i.crs && i.crs.label })), info: document.querySelector('#view-geo .gm-info').textContent,
      imgs: document.querySelectorAll('#view-geo img.go-photo').length, cad: getComputedStyle(document.getElementById('view-image')).display };
  });
  console.log(JSON.stringify(st, null, 1));
  check('写真 2 枚と .shp 2 個を重ねる', st.items.filter(i => i.drawn).length === 4 && st.imgs === 2, st.info);
  check('JPEG の系は GeoTIFF の系を使う', st.items.some(i => /jpg$/.test(i.n) && i.drawn));
  check('元の表示を隠す', st.cad === 'none');
  if (shots) { await page.waitForTimeout(1500); await page.screenshot({ path: path.join(shots, 'geo-1.png') }); }
  // 地物を押す: 全体を出してから、roads の 1 本目の線の 2 つ目の頂点
  await page.evaluate(() => window.EDelivViewer.geo.fit(true));
  await page.waitForTimeout(500);
  const at = await page.evaluate(() => {
    const g = window.EDelivViewer.geo, it = g.items.find(i => i.rec.name === 'roads.shp');
    let ll = null;
    it.layer.eachLayer(l => { if (!ll && l.getLatLngs) { const a = l.getLatLngs().flat(3); ll = a[1]; } });
    const p = g.map.latLngToContainerPoint(ll), b = g.map.getContainer().getBoundingClientRect();
    return { x: b.left + p.x, y: b.top + p.y };
  });
  await page.mouse.click(at.x, at.y);
  await page.waitForFunction(() => /市道/.test((document.querySelector('#view-geo .leaflet-popup-content') || {}).textContent || ''), null, { timeout: 5000 }).catch(() => {});
  const pop = await page.evaluate(() => (document.querySelector('#view-geo .leaflet-popup-content') || {}).textContent || '');
  check('地物を押すと .dbf の行が出る', /市道 [12] 号線/.test(pop) && /NAME/.test(pop), pop.slice(0, 80));
  if (shots) { await page.waitForTimeout(1500); await page.screenshot({ path: path.join(shots, 'geo-2.png') }); }
  // 一覧で外す・系を選び直す
  await page.evaluate(() => { const c = [...document.querySelectorAll('#view-geo .go-item')].find(x => /photo2/.test(x.textContent)).querySelector('input'); c.click(); });
  await page.waitForTimeout(500);
  check('チェックを外すと消える', await page.evaluate(() => document.querySelectorAll('#view-geo img.go-photo').length === 1));
  // Esc で閉じて元の表示に戻る
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  const back = await page.evaluate(() => ({ open: window.EDelivViewer.geo.isOpen, geo: getComputedStyle(document.getElementById('view-geo')).display, img: getComputedStyle(document.getElementById('view-image')).display }));
  check('Esc で閉じて元の表示に戻る', !back.open && back.geo === 'none' && back.img !== 'none', JSON.stringify(back));
  // .shp から G で開く
  await page.evaluate(() => window.EDelivViewer.jumpToFileName('area.shp'));
  await page.waitForFunction(() => window.EDelivViewer.geo.offered && window.currentCadRenderer && window.currentCadRenderer.shpState, null, { timeout: 15000 });
  await page.locator('#file-tree').focus().catch(() => {});
  await page.keyboard.press('g');
  await page.waitForFunction(() => { const g = window.EDelivViewer.geo; return g.isOpen && g.items.length && g.items.every(i => !i.on || i.layer || i.warn); }, null, { timeout: 30000 }).catch(() => {});
  check('.shp から G で開く', await page.evaluate(() => window.EDelivViewer.geo.isOpen && window.EDelivViewer.geo.items[0].rec.name === 'area.shp'));
  if (shots) await page.screenshot({ path: path.join(shots, 'geo-3.png') });
  // 次のファイルへ送ると閉じる
  await page.evaluate(() => window.EDelivViewer.jumpToFileName('photo2.jpg'));
  await page.waitForTimeout(800);
  check('別のファイルを開くと閉じる', await page.evaluate(() => !window.EDelivViewer.geo.isOpen && getComputedStyle(document.getElementById('view-geo')).display === 'none'));
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて ok');
process.exit(errors.length ? 1 : 0);
