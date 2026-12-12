// 【追加 0.3392】LandXML の測点の付け替え (StaEquation) の煙試験: その場で作った LandXML を開き、平面の目盛り・付け替えの印・縦断の軸・
// 横断の測点の名前が付け替えた後の値になることを確かめる。
//   node tests/regress/landxml-staeq-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
//   Edge が無いときは QD_BROWSER に Chrome などの実行ファイルを入れる
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], shots = process.argv[3];
if (shots) fs.mkdirSync(shots, { recursive: true });
const xml = '<?xml version="1.0" encoding="UTF-8"?><LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2"><Units><Metric linearUnit="meter"/></Units>' +
  '<Alignments><Alignment name="本線" length="200" staStart="0"><CoordGeom><Line><Start>0 0</Start><End>0 200</End></Line></CoordGeom>' +
  '<StaEquation staInternal="100" staBack="100" staAhead="120"/><StaEquation staInternal="150" staBack="170" staAhead="140"/>' +
  '<Profile name="p"><ProfAlign name="計画"><PVI>0 10</PVI><PVI>200 12</PVI></ProfAlign></Profile>' +
  '<CrossSects><CrossSect sta="160" name="No.7"><CrossSectSurf name="地盤"><PntList2D>-5 10 5 10</PntList2D></CrossSectSurf></CrossSect>' +
  '<CrossSect sta="40" name="No.2"><CrossSectSurf name="地盤"><PntList2D>-5 10 5 10</PntList2D></CrossSectSurf></CrossSect></CrossSects>' +
  '</Alignment></Alignments></LandXML>';
const files = [{ name: 'staeq.xml', b64: Buffer.from(xml).toString('base64') }];
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.addInitScript(files => {
    window.showDirectoryPicker = async () => {
      const list = files.map(f => { const s = atob(f.b64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return new File([u], f.name, { lastModified: 0 }); });
      return { kind: 'directory', name: 'PC', async *values() { for (const f of list) yield { kind: 'file', name: f.name, getFile: async () => f }; } };
    };
  }, files);
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  await page.evaluate(() => window.EDelivViewer.jumpToFileName('staeq.xml'));
  await page.waitForTimeout(1200);
  await page.evaluate(() => document.getElementById('text-mode-draw').click());
  await page.waitForTimeout(1200);
  const tab = async t => { await page.evaluate(t => { const b = Array.from(document.querySelectorAll('#view-md .gm-bar button')).find(x => x.textContent === t); if (b) b.click(); }, t); await page.waitForTimeout(800); };
  await tab('平面');
  const labs = await page.evaluate(() => Array.from(document.querySelectorAll('#view-md svg .ld-lab')).map(e => (e.classList.contains('ld-eq') ? '*' : '') + e.textContent));
  if (shots) await page.screenshot({ path: path.join(shots, 'staeq-plan.png') });
  check('付け替えの印', labs.includes('*100 = 120') && labs.includes('*170 = 140'), JSON.stringify(labs));
  check('目盛りは付け替えた後の値', ['No.0', 'No.4', 'No.8', 'No.7', 'No.9'].every(x => labs.includes(x)) && !labs.includes('No.5') && !labs.includes('No.6'), JSON.stringify(labs));
  await tab('横断');
  const sect = await page.evaluate(() => ({ opts: Array.from(document.querySelectorAll('#view-md .gm-bar select option')).map(o => o.textContent), info: (document.querySelector('#view-md .ld-info') || {}).textContent }));
  if (shots) await page.screenshot({ path: path.join(shots, 'staeq-sect.png') });
  check('横断の測点', sect.opts.includes('No.7 (150 m (内部 160 m))') && sect.opts.includes('No.2 (40 m)'), JSON.stringify(sect));
  await tab('縦断');
  const prof = await page.evaluate(() => Array.from(document.querySelectorAll('#view-md svg text')).map(e => e.textContent));
  if (shots) await page.screenshot({ path: path.join(shots, 'staeq-prof.png') });
  check('縦断の軸も付け替えた後の値', prof.some(t => t === '170') || prof.some(t => t === '140'), JSON.stringify(prof.slice(0, 30)));
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて ok');
process.exit(errors.length ? 1 : 0);
