// 点群の道具の煙試験 (0.1071〜): 見本の点群 (地表・道路・建物・木・ノイズに分類した LAS) をその場で作ってフォルダとして開き、
// 見やすさ (陰影・色の範囲・凡例・分類の入り切り) などの道具が動くこと、ページにエラーが出ないことを確かめる。
//   node tests/regress/point-tools-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
//   WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { makeSamples } from './point-tools-samples.mjs';

const html = process.argv[2], shots = process.argv[3];
if (shots) fs.mkdirSync(shots, { recursive: true });
const files = makeSamples();
const names = Object.keys(files);
const data = Object.fromEntries(names.map(n => [n, Buffer.from(files[n]).toString('base64')]));

const browser = await chromium.launch({ ...(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER } : { channel: 'msedge' }), headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP', acceptDownloads: true });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|blob:/.test(m.text())) check('コンソールのエラー', false, m.text().slice(0, 200)); });
  await page.exposeFunction('__qdRead', n => data[n]);
  await page.addInitScript(ns => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'POINTS', async *values() {
      for (const n of ns) yield { kind: 'file', name: n, getFile: async () => {
        const b = atob(await window.__qdRead(n)), u = new Uint8Array(b.length);
        for (let k = 0; k < b.length; k++) u[k] = b.charCodeAt(k);
        return new File([u], n, { lastModified: 0 });
      } };
    } });
  }, names);
  const shot = async n => { if (shots) await page.screenshot({ path: path.join(shots, n + '.png') }); };
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  const open = async n => {
    await page.evaluate(x => window.EDelivViewer.jumpToFileName(x), n);
    await page.waitForFunction(() => { const v = document.getElementById('view-points'); return v && getComputedStyle(v).display !== 'none' && v.querySelector('canvas.pv-canvas') && v.querySelector('.pv-info'); }, null, { timeout: 60000 });
    await page.waitForTimeout(700);
  };
  const click = async (text) => page.evaluate(t => { const b = Array.from(document.querySelectorAll('#view-points .pv-tools button, #view-points .pv-panel button, #view-points .pv-results button')).find(x => x.textContent === t); if (!b) return false; b.click(); return true; }, text);

  // ---- 0.1071 見やすさ ----
  await open('site.las');
  const st0 = await page.evaluate(() => ({ edl: document.querySelector('#view-points .pv-tools button[aria-pressed="true"]')?.textContent, legend: !document.querySelector('#view-points .pv-legend').hidden }));
  check('陰影が既定で入っている', st0.edl === '陰影');
  await shot('1071-rgb-edl');
  await page.evaluate(() => { const s = document.querySelector('#view-points .pv-tools select'); s.value = 'height'; s.dispatchEvent(new Event('change')); });
  await page.waitForTimeout(300);
  check('高さのときは凡例を出す', await page.evaluate(() => !document.querySelector('#view-points .pv-legend').hidden));
  check('色・分類の欄を開く', await click('色・分類') && await page.evaluate(() => !document.querySelector('#view-points .pv-panel').hidden));
  const rows = await page.evaluate(() => Array.from(document.querySelectorAll('#view-points .pv-cls')).map(r => r.textContent));
  check('分類の行 (地表・植生・建物・ノイズ・道路)', rows.length === 5 && /2 地表/.test(rows.join()) && /6 建物/.test(rows.join()), rows.join(' | '));
  const r0 = await page.evaluate(() => [document.querySelector('#view-points .pv-panel input[type=number]').value, document.querySelectorAll('#view-points .pv-panel input[type=number]')[1].value]);
  await click('自動');
  await page.waitForTimeout(200);
  const r1 = await page.evaluate(() => [document.querySelector('#view-points .pv-panel input[type=number]').value, document.querySelectorAll('#view-points .pv-panel input[type=number]')[1].value]);
  check('「自動」で範囲が狭まる', Number(r1[0]) > Number(r0[0]) && Number(r1[1]) < Number(r0[1]), r0.join('〜') + ' → ' + r1.join('〜'));
  await shot('1071-height-auto-panel');
  // 建物とノイズを隠す
  await page.evaluate(() => { for (const r of document.querySelectorAll('#view-points .pv-cls')) if (/建物|ノイズ/.test(r.textContent)) { const c = r.querySelector('input'); c.checked = false; c.dispatchEvent(new Event('change')); } });
  await page.waitForTimeout(300);
  await page.evaluate(() => { const s = document.querySelector('#view-points .pv-tools select'); s.value = 'class'; s.dispatchEvent(new Event('change')); });
  await page.waitForTimeout(300);
  check('分類のときは凡例を出さない', await page.evaluate(() => document.querySelector('#view-points .pv-legend').hidden));
  await shot('1071-class-hidden');
  await click('陰影');
  await page.waitForTimeout(300);
  await shot('1071-class-noedl');
  await click('陰影');
  await page.keyboard.press('Escape');
  await page.evaluate(() => { for (const r of document.querySelectorAll('#view-points .pv-cls input')) { r.checked = true; r.dispatchEvent(new Event('change')); } });
  await click('閉じる');

  // ---- 0.1072 測定 (点・距離・角度・面積・折れ線、結果の一覧) ----
  await page.keyboard.press('1');   // 真上から
  await page.evaluate(() => document.getElementById('view-points').focus());
  await page.keyboard.press('1');
  await page.waitForTimeout(300);
  await click('測定');
  const box = await page.locator('#view-points canvas.pv-canvas').boundingBox();
  const at = (fx, fy) => [box.x + box.width * fx, box.y + box.height * fy];
  const setKind = k => page.evaluate(k => { const s = Array.from(document.querySelectorAll('#view-points .pv-tools select')).find(x => x.title === '測るもの'); s.value = k; s.dispatchEvent(new Event('change')); }, k);
  const tap = async (fx, fy) => { const [x, y] = at(fx, fy); await page.mouse.click(x, y); await page.waitForTimeout(120); };
  await setKind('point'); await tap(0.5, 0.5);
  await setKind('dist'); await tap(0.4, 0.5); await tap(0.6, 0.5);
  await setKind('angle'); await tap(0.4, 0.4); await tap(0.5, 0.5); await tap(0.6, 0.4);
  await setKind('area'); await tap(0.42, 0.42); await tap(0.58, 0.42); await tap(0.58, 0.58); await tap(0.42, 0.58); await page.keyboard.press('Enter');
  await setKind('line'); await tap(0.35, 0.65); await tap(0.45, 0.62);
  { const [x, y] = at(0.55, 0.66); await page.mouse.dblclick(x, y); }
  await page.waitForTimeout(300);
  const res = await page.evaluate(() => Array.from(document.querySelectorAll('#view-points .pv-res-list li')).map(l => l.textContent));
  console.log('   ' + res.join('\n    '));
  check('測った結果が 5 つ (点・距離・角度・面積・折れ線)', res.length === 5 && /#1 点.*x .*分類 /.test(res[0]) && /#2 距離.*斜距離/.test(res[1]) && /#3 角度.*°/.test(res[2]) && /#4 面積.*水平の面積 [\d,.]+ m²/.test(res[3]) && /#5 折れ線.*点の数 3/.test(res[4]));
  check('面積を閉じたあとの帯の 1 行', await page.evaluate(() => /折れ線: 延長/.test(document.querySelector('#view-points .pv-info').textContent)));
  await shot('1072-measure');
  const dl = page.waitForEvent('download', { timeout: 5000 }).catch(() => null);
  await click('CSV');
  const d = await dl;
  const csv = d ? fs.readFileSync(await d.path(), 'utf8') : '';
  check('CSV で保存', /^\ufeff番号,種類,値,点/.test(csv) && csv.trim().split('\r\n').length === 6, d ? d.suggestedFilename() : 'ダウンロードなし');
  await page.evaluate(() => document.querySelector('#view-points .pv-res-list li button').click());
  check('1 つ消す', await page.evaluate(() => document.querySelectorAll('#view-points .pv-res-list li').length === 4));
  await click('測定');
  check('測定を終えても結果は残す', await page.evaluate(() => !document.querySelector('#view-points .pv-results').hidden));
  await click('すべて消す');

  // ---- 0.1073 断面図 ----
  await page.evaluate(() => { const s = document.querySelector('#view-points .pv-tools select'); s.value = 'rgb'; s.dispatchEvent(new Event('change')); });
  await click('断面図');
  await page.waitForTimeout(300);
  await tap(0.45, 0.35); await tap(0.78, 0.5);   // 斜めの線 (建物と木を横切る)
  await page.waitForTimeout(500);
  const pinfo = await page.evaluate(() => (document.querySelector('#view-points .pv-prof-info') || {}).textContent || '');
  const pn = Number((/帯の点 ([\d,]+)/.exec(pinfo) || [0, '0'])[1].replace(/,/g, ''));
  check('断面図の帯の点', pn > 100, pinfo);
  const clickProf = async (text) => page.evaluate(t => { const b = Array.from(document.querySelectorAll('#view-points .pv-prof-bar button')).find(x => x.textContent === t); if (b) b.click(); return !!b; }, text);
  const cb = await page.locator('#view-points .pv-prof-canvas').boundingBox();
  await page.mouse.click(cb.x + cb.width * 0.3, cb.y + cb.height * 0.6); await page.waitForTimeout(150);
  await page.mouse.click(cb.x + cb.width * 0.7, cb.y + cb.height * 0.6); await page.waitForTimeout(300);
  const pinfo2 = await page.evaluate(() => document.querySelector('#view-points .pv-prof-info').textContent);
  check('断面図の上で測る', /水平距離 .* 高低差 /.test(pinfo2), pinfo2);
  await shot('1073-profile');
  await clickProf('次 ▶'); await page.waitForTimeout(400);
  const pinfo3 = await page.evaluate(() => document.querySelector('#view-points .pv-prof-info').textContent);
  check('次の断面へずらす', /帯の点/.test(pinfo3) && pinfo3 !== pinfo2, pinfo3);
  const dl2 = page.waitForEvent('download', { timeout: 5000 }).catch(() => null);
  await clickProf('CSV');
  const d2 = await dl2;
  const csv2 = d2 ? fs.readFileSync(await d2.path(), 'utf8') : '';
  check('断面図の点の CSV', /^\ufeffA からの距離/.test(csv2) && csv2.split('\r\n').length > 50);
  await clickProf('閉じる');
  check('断面図を閉じる', await page.evaluate(() => !document.querySelector('#view-points .pv-prof')));
} catch (e) {
  check('例外', false, String(e && e.stack || e).split('\n').slice(0, 3).join(' '));
} finally {
  await browser.close();
}
console.log(errors.length ? '\nNG ' + errors.length + ' 件' : '\nすべて ok');
process.exit(errors.length ? 1 : 0);
