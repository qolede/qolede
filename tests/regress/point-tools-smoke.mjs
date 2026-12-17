// 点群の道具の煙試験 (0.1071〜): 見本の点群 (地表・道路・建物・木・ノイズに分類した LAS) をその場で作ってフォルダとして開き、
// 見やすさ (陰影・色の範囲・凡例・分類の入り切り) などの道具が動くこと、ページにエラーが出ないことを確かめる。
//   node tests/regress/point-tools-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
//   WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { makeSamples, DESIGN_PATCH, BEFORE } from './point-tools-samples.mjs';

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
  const pn = Number((/帯の点 ([\d,]+)/.exec(pinfo) || [0, '0'])[1].replaceAll(',', ''));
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

  // ---- 0.1074 設計面 (LandXML) と比べる ----
  check('「比べる」を押す', await click('比べる'));
  await page.waitForFunction(() => /規格値 ±50 mm の内/.test((document.querySelector('#view-points .pv-cmp-stats') || {}).textContent || ''), null, { timeout: 30000 });
  const cs = await page.evaluate(() => ({
    status: document.querySelector('#view-points .pv-cmp-status').textContent,
    stats: document.querySelector('#view-points .pv-cmp-stats').textContent,
    surf: Array.from(document.querySelectorAll('#view-points .pv-cmp select')).map(s => s.hidden ? '' : s.options[s.selectedIndex].textContent).join(' | '),
    mode: document.querySelector('#view-points .pv-tools select').value,
    legend: !document.querySelector('#view-points .pv-legend').hidden
  }));
  console.log('   ' + cs.status + '\n    ' + cs.surf + '\n    ' + cs.stats);
  check('成果品の中の LandXML を見つけ、計画面を選ぶ', /design\.xml/.test(cs.surf) && /計画面/.test(cs.surf), cs.surf);
  check('色の付け方が「差」になり凡例を出す', cs.mode === 'diff' && cs.legend);
  // 建物・木・ノイズを隠すと、地表と道路だけ: 設計面は −2 cm なので点は +2 cm 前後、パッチ (30 m × 20 m) だけ −15 cm
  await page.evaluate(() => { const b = Array.from(document.querySelectorAll('#view-points .pv-tools button')).find(x => x.textContent === '色・分類'); b.click(); for (const r of document.querySelectorAll('#view-points .pv-cls')) if (/建物|ノイズ|植生/.test(r.textContent)) { const c = r.querySelector('input'); c.checked = false; c.dispatchEvent(new Event('change')); } b.click(); });
  await page.waitForTimeout(500);
  const st2 = await page.evaluate(() => document.querySelector('#view-points .pv-cmp-stats').textContent);
  const pct = Number((/規格値 ±50 mm の内 ([\d.]+) %/.exec(st2) || [0, 0])[1]);
  const patch = (DESIGN_PATCH.e1 - DESIGN_PATCH.e0) * (DESIGN_PATCH.n1 - DESIGN_PATCH.n0) / (160 * 130) * 100;
  check('地表だけの規格値の内の割合 (パッチの分だけ外)', pct > 100 - patch - 2 && pct < 100 - patch + 1, pct + ' % (見込み ' + (100 - patch).toFixed(1) + ' %) ' + st2);
  check('最小はパッチの −15 cm 前後', /最小 −0\.1[3-7]/.test(st2), st2);
  await shot('1074-compare');
  // 規格値の外だけ
  await page.evaluate(() => { const s = Array.from(document.querySelectorAll('#view-points .pv-cmp select')).find(x => x.getAttribute('aria-label') === '描く点'); s.value = '2'; s.dispatchEvent(new Event('change')); });
  await page.waitForTimeout(300);
  await shot('1074-compare-out-only');
  await page.evaluate(() => { const s = Array.from(document.querySelectorAll('#view-points .pv-cmp select')).find(x => x.getAttribute('aria-label') === '描く点'); s.value = '0'; s.dispatchEvent(new Event('change')); });
  // 断面図に設計面の線
  await click('断面図'); await page.waitForTimeout(300);
  await tap(0.45, 0.66); await tap(0.68, 0.66);   // パッチを横切る
  await page.waitForTimeout(500);
  check('比べながら断面図を出す', await page.evaluate(() => !!document.querySelector('#view-points .pv-prof')));
  await shot('1074-profile-surface');
  await page.evaluate(() => { const b = Array.from(document.querySelectorAll('#view-points .pv-prof-bar button')).find(x => x.textContent === '閉じる'); if (b) b.click(); });
  const dl3 = page.waitForEvent('download', { timeout: 5000 }).catch(() => null);
  await page.evaluate(() => Array.from(document.querySelectorAll('#view-points .pv-cmp button')).find(x => x.textContent === 'CSV').click());
  const d3 = await dl3;
  const csv3 = d3 ? fs.readFileSync(await d3.path(), 'utf8') : '';
  check('集計の CSV', /^\ufeff項目,値/.test(csv3) && /比べた相手,design\.xml ・ 計画面/.test(csv3), d3 ? d3.suggestedFilename() : 'ダウンロードなし');
  // 面を「現況」に替えると、ほぼ全部が規格値の内
  await page.evaluate(() => { const s = Array.from(document.querySelectorAll('#view-points .pv-cmp select')).find(x => x.getAttribute('aria-label') === '比べる面'); s.value = '0'; s.dispatchEvent(new Event('change')); });
  await page.waitForFunction(() => /現況/.test(document.querySelector('#view-points .pv-cmp-status').textContent) && /規格値/.test(document.querySelector('#view-points .pv-cmp-stats').textContent), null, { timeout: 30000 });
  await page.waitForTimeout(300);
  const st3 = await page.evaluate(() => document.querySelector('#view-points .pv-cmp-stats').textContent);
  const pct3 = Number((/規格値 ±50 mm の内 ([\d.]+) %/.exec(st3) || [0, 0])[1]);
  check('現況の面とはほぼ規格値の内', pct3 > 99, st3);
  // 計画面との土量 (地表は 2 cm 上、パッチ 30 m × 20 m は 15 cm 下): 盛土 ≒ 0.02 × (20800 − 600)、切土 ≒ 0.15 × 600
  // ---- 0.1075 点群どうしの差と土量 ----
  await page.evaluate(() => { const s = Array.from(document.querySelectorAll('#view-points .pv-cmp select')).find(x => x.getAttribute('aria-label') === '比べる相手のファイル'); const o = Array.from(s.options).find(x => /before\.las/.test(x.textContent)); s.value = o.value; s.dispatchEvent(new Event('change')); });
  await page.waitForFunction(() => /before\.las \(点群/.test(document.querySelector('#view-points .pv-cmp-status').textContent) && /土量/.test(document.querySelector('#view-points .pv-cmp-stats').textContent), null, { timeout: 60000 });
  await page.waitForTimeout(300);
  const st4 = await page.evaluate(() => ({ s: document.querySelector('#view-points .pv-cmp-stats').textContent, st: document.querySelector('#view-points .pv-cmp-status').textContent, mesh: document.querySelector('#view-points .pv-cmp input[type=checkbox]').checked }));
  console.log('   ' + st4.st + '\n    ' + st4.s);
  const num = re => Number(((re.exec(st4.s) || [0, 'NaN'])[1]).replaceAll(',', ''));
  const fill = num(/盛土 ([\d,.]+) m³/), cut = num(/切土 ([\d,.]+) m³/);
  const ef = (BEFORE.fill.e1 - BEFORE.fill.e0) * (BEFORE.fill.n1 - BEFORE.fill.n0) * -BEFORE.fill.dz, ec = (BEFORE.cut.e1 - BEFORE.cut.e0) * (BEFORE.cut.n1 - BEFORE.cut.n0) * BEFORE.cut.dz;
  check('前の点群との土量: 盛土 (地表のゆらぎの分だけ多め)', fill > ef && fill < ef * 1.1, fill + ' m³ (見込み ' + ef + ')');
  check('前の点群との土量: 切土 (同じ)', cut > ec && cut < ec * 1.5, cut + ' m³ (見込み ' + ec + ')');
  check('前の点群との土量: 差し引き', Math.abs(fill - cut - (ef - ec)) < (ef - ec) * 0.03, (fill - cut).toFixed(1) + ' m³ (見込み ' + (ef - ec) + ')');
  await shot('1075-cloud-diff');
  // 分類を全部出すと、建物・木の分だけ盛土が増え、相手の升も作り直す
  await page.evaluate(() => { const b = Array.from(document.querySelectorAll('#view-points .pv-tools button')).find(x => x.textContent === '色・分類'); b.click(); for (const r of document.querySelectorAll('#view-points .pv-cls input')) { r.checked = true; r.dispatchEvent(new Event('change')); } b.click(); });
  await page.waitForTimeout(1200);
  const st5 = await page.evaluate(() => document.querySelector('#view-points .pv-cmp-stats').textContent);
  const fill5 = Number(((/盛土 ([\d,.]+) m³/.exec(st5) || [0, 'NaN'])[1]).replaceAll(',', ''));
  check('建物・木を入れると盛土が増える', fill5 > fill + 500, fill5 + ' m³');
  const dl4 = page.waitForEvent('download', { timeout: 5000 }).catch(() => null);
  await page.evaluate(() => Array.from(document.querySelectorAll('#view-points .pv-cmp button')).find(x => x.textContent === 'CSV').click());
  const d4 = await dl4;
  const csv4 = d4 ? fs.readFileSync(await d4.path(), 'utf8') : '';
  check('点群との差の CSV に土量', /盛土 \(相手より高い分\) の体積,\d/.test(csv4) && /比べた相手,before\.las/.test(csv4), d4 ? d4.suggestedFilename() + ' ' + csv4.slice(0, 300).replaceAll('\r\n', ' | ') : 'ダウンロードなし');
  // ---- 0.1142 最も近い点との距離 (C2C) ----
  await page.evaluate(() => { const s = Array.from(document.querySelectorAll('#view-points .pv-cmp select')).find(x => x.getAttribute('aria-label') === '比べ方'); s.value = 'c2c'; s.dispatchEvent(new Event('change')); });
  await page.waitForFunction(() => /最も近い点との距離/.test(document.querySelector('#view-points .pv-cmp-status').textContent) && /規格値/.test(document.querySelector('#view-points .pv-cmp-stats').textContent), null, { timeout: 60000 });
  await page.waitForTimeout(300);
  const st9 = await page.evaluate(() => ({ s: document.querySelector('#view-points .pv-cmp-stats').textContent, st: document.querySelector('#view-points .pv-cmp-status').textContent }));
  console.log('   ' + st9.st + '\n    ' + st9.s);
  const mx9 = Number(((/最大 \+([\d.]+) m/.exec(st9.s)) || [0, 'NaN'])[1]);
  check('C2C: 土量は出さない・距離は相手の点の間隔ほど', !/土量/.test(st9.s) && /比べた点 [\d,]+/.test(st9.s) && mx9 > 0.3, st9.s.slice(0, 160));
  await shot('1142-c2c');
  await page.evaluate(() => { const s = Array.from(document.querySelectorAll('#view-points .pv-cmp select')).find(x => x.getAttribute('aria-label') === '比べ方'); s.value = 'z'; s.dispatchEvent(new Event('change')); });
  await page.waitForFunction(() => /土量/.test(document.querySelector('#view-points .pv-cmp-stats').textContent), null, { timeout: 60000 });
  check('高さの差に戻すと土量を出す', true);
  await click('比べる');
  check('閉じると色の付け方を戻す', await page.evaluate(() => !document.querySelector('#view-points .pv-cmp') && document.querySelector('#view-points .pv-tools select').value !== 'diff' && !Array.from(document.querySelector('#view-points .pv-tools select').options).some(o => o.value === 'diff')));

  // ---- 0.1076 切り出し・書き出し ----
  await page.evaluate(() => { const s = document.querySelector('#view-points .pv-tools select'); s.value = 'class'; s.dispatchEvent(new Event('change')); });
  await page.evaluate(() => document.getElementById('view-points').focus());
  await page.keyboard.press('1');
  await page.waitForTimeout(300);
  check('「切り出し」を押す', await click('切り出し') && await page.evaluate(() => !document.querySelector('#view-points .pv-crop').hidden));
  const total = await page.evaluate(() => Number((/残した点 ([\d,]+)/.exec(document.querySelector('#view-points .pv-crop .pv-cmp-status').textContent) || [0, '0'])[1].replaceAll(',', '')));
  // 真ん中あたりの四角を描いて閉じる (Enter)
  await tap(0.4, 0.35); await tap(0.6, 0.35); await tap(0.6, 0.6); await tap(0.4, 0.6);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  check('多角形を閉じると「内側を残す」が押せる', await page.evaluate(() => !Array.from(document.querySelectorAll('#view-points .pv-crop button')).find(x => x.textContent === '内側を残す').disabled));
  await shot('1076-crop-poly');
  await page.evaluate(() => Array.from(document.querySelectorAll('#view-points .pv-crop button')).find(x => x.textContent === '内側を残す').click());
  await page.waitForTimeout(400);
  const kept = await page.evaluate(() => Number((/残した点 ([\d,]+)/.exec(document.querySelector('#view-points .pv-crop .pv-cmp-status').textContent) || [0, '0'])[1].replaceAll(',', '')));
  check('内側だけ残す (全体の 1〜2 割ほど)', kept > total * 0.08 && kept < total * 0.3, kept + ' / ' + total);
  check('帯に切り出しの行', await page.evaluate(() => /切り出し: 残した点/.test(document.querySelector('#view-points .pv-info').textContent)));
  await shot('1076-crop-kept');
  // もう一度、左半分を外す (重ねて切る)
  await tap(0.3, 0.2); await tap(0.5, 0.2); await tap(0.5, 0.8); await tap(0.3, 0.8);
  { const [x, y] = at(0.3, 0.8); await page.mouse.dblclick(x, y); }
  await page.waitForTimeout(200);
  await page.evaluate(() => Array.from(document.querySelectorAll('#view-points .pv-crop button')).find(x => x.textContent === '外側を残す').click());
  await page.waitForTimeout(400);
  const kept2 = await page.evaluate(() => Number((/残した点 ([\d,]+)/.exec(document.querySelector('#view-points .pv-crop .pv-cmp-status').textContent) || [0, '0'])[1].replaceAll(',', '')));
  await page.evaluate(() => Array.from(document.querySelectorAll('#view-points .pv-crop button')).find(x => x.textContent === '残した点に合わせる').click());
  await page.waitForTimeout(400);
  await shot('1076-crop-fit');
  check('重ねて切ると半分ほどに', kept2 > kept * 0.3 && kept2 < kept * 0.7, kept2 + ' / ' + kept);
  // LAS に書き出して読み直す点の数
  const dl5 = page.waitForEvent('download', { timeout: 10000 }).catch(() => null);
  await page.evaluate(() => Array.from(document.querySelectorAll('#view-points .pv-crop button')).find(x => x.textContent === 'LAS').click());
  const d5 = await dl5;
  const las = d5 ? fs.readFileSync(await d5.path()) : Buffer.alloc(0);
  const lasN = las.length > 227 ? las.readUInt32LE(107) : -1;
  check('LAS に書き出す (残した点の数・点形式 2・EPSG)', las.slice(0, 4).toString() === 'LASF' && lasN === kept2 && las[104] === 2 && las.readUInt16LE(281 + 14) === 6677, lasN + ' 点');
  const dl6 = page.waitForEvent('download', { timeout: 10000 }).catch(() => null);
  await page.evaluate(() => Array.from(document.querySelectorAll('#view-points .pv-crop button')).find(x => x.textContent === 'CSV').click());
  const d6 = await dl6;
  const csv6 = d6 ? fs.readFileSync(await d6.path(), 'utf8') : '';
  check('CSV に書き出す', /^\ufeffx \(m\),y \(m\),z \(m\),強度/.test(csv6) && csv6.trim().split('\r\n').length === kept2 + 1, (csv6.trim().split('\r\n').length - 1) + ' 行');
  // 分類を隠すと書き出す点も減る
  await page.evaluate(() => { const b = Array.from(document.querySelectorAll('#view-points .pv-tools button')).find(x => x.textContent === '色・分類'); b.click(); for (const r of document.querySelectorAll('#view-points .pv-cls')) if (/建物/.test(r.textContent)) { const c = r.querySelector('input'); c.checked = false; c.dispatchEvent(new Event('change')); } b.click(); });
  const dl7 = page.waitForEvent('download', { timeout: 10000 }).catch(() => null);
  await page.evaluate(() => Array.from(document.querySelectorAll('#view-points .pv-crop button')).find(x => x.textContent === 'LAS').click());
  const d7 = await dl7;
  const las7 = d7 ? fs.readFileSync(await d7.path()) : Buffer.alloc(0);
  check('隠した分類は書き出さない', las7.length > 227 && las7.readUInt32LE(107) < kept2, (las7.length > 227 ? las7.readUInt32LE(107) : -1) + ' 点');
  await page.evaluate(() => Array.from(document.querySelectorAll('#view-points .pv-crop button')).find(x => x.textContent === '全部に戻す').click());
  await page.waitForTimeout(300);
  check('全部に戻す', await page.evaluate(() => document.querySelector('#view-points .pv-info div:not([hidden])') && !/切り出し: 残した点/.test(Array.from(document.querySelectorAll('#view-points .pv-info div')).filter(d => !d.hidden).map(d => d.textContent).join())));
  await click('切り出し');
  check('欄を閉じる', await page.evaluate(() => document.querySelector('#view-points .pv-crop').hidden));

  // ---- 0.1077 点群から格子 ----
  check('「格子」を押す', await click('格子') && await page.evaluate(() => !document.querySelector('#view-points .pv-grid').hidden));
  const cellTxt = await page.evaluate(() => { const s = document.querySelector('#view-points .pv-grid select'); return s.options[s.selectedIndex].textContent; });
  check('升の大きさは点の間隔から', /点の間隔から/.test(cellTxt), cellTxt);
  // 地表だけにして、升 1 m・最低で
  await page.evaluate(() => { const b = Array.from(document.querySelectorAll('#view-points .pv-tools button')).find(x => x.textContent === '色・分類'); b.click(); for (const r of document.querySelectorAll('#view-points .pv-cls')) { const c = r.querySelector('input'); c.checked = /地表|道路/.test(r.textContent); c.dispatchEvent(new Event('change')); } b.click(); });
  await page.evaluate(() => { const [c, m] = document.querySelectorAll('#view-points .pv-grid select'); c.value = '1'; m.value = 'min'; });
  const dl8 = page.waitForEvent('download', { timeout: 10000 }).catch(() => null);
  await page.evaluate(() => Array.from(document.querySelectorAll('#view-points .pv-grid button')).find(x => x.textContent === 'ASC').click());
  const d8 = await dl8;
  const asc = d8 ? fs.readFileSync(await d8.path(), 'utf8') : '';
  check('ASC に書き出す (200 × 150 升前後)', /^ncols 20\d\r\nnrows 15\d\r\nxllcorner -1200\d\r\nyllcorner -3600\d\r\ncellsize 1\r\nNODATA_value -9999/.test(asc), asc.slice(0, 90).replaceAll('\r\n', ' | '));
  await page.evaluate(() => Array.from(document.querySelectorAll('#view-points .pv-grid button')).find(x => x.textContent === '段彩で見る').click());
  await page.waitForFunction(() => document.querySelector('#view-points .gv-wrap canvas'), null, { timeout: 30000 });
  await page.waitForTimeout(800);
  const gi = await page.evaluate(() => document.querySelector('#view-points .gv-wrap .pv-info').textContent);
  check('段彩で見る (点群から作った格子)', /点群から作った格子/.test(gi) && /第 9 系/.test(gi), gi.slice(0, 200));
  await shot('1077-grid');
  await page.evaluate(() => Array.from(document.querySelectorAll('#view-points .pv-tools button')).find(x => x.textContent === '3D').click());
  await page.waitForTimeout(1200);
  await shot('1077-grid-3d');
  await page.evaluate(() => Array.from(document.querySelectorAll('#view-points .pv-tools button')).find(x => x.textContent === '点群').click());
  await page.waitForFunction(() => document.querySelector('#view-points canvas.pv-canvas') && document.querySelector('#view-points .pv-info'), null, { timeout: 60000 });
  check('「点群」で点群に戻る', await page.evaluate(() => !document.querySelector('#view-points .gv-wrap')));
} catch (e) {
  check('例外', false, String(e && e.stack || e).split('\n').slice(0, 3).join(' '));
} finally {
  await browser.close();
}
console.log(errors.length ? '\nNG ' + errors.length + ' 件' : '\nすべて ok');
process.exit(errors.length ? 1 : 0);
