// 【追加 0.1713】MPEG-1 の .mpg の煙試験: 組み立てた HTML で .mpg (MPEG-1 の映像と MP2 の音、B コマあり) を開き、MP4 に作り直して
// video 要素で再生できる (大きさ・長さが合う) ことと、MPEG-2 の .mpg は作り直さずに案内を出すことを確かめる。
//   node tests/regress/mpeg1-smoke.mjs <Qolede0NNN.html> [画面を撮るフォルダ]
// 見本は ffmpeg でその場で作る (ffmpeg が無ければ飛ばす)。ブラウザは Edge。QD_BROWSER に実行ファイルを指すと、それを使う。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], shots = process.argv[3];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-mpeg1-'));
const ff = (args) => spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { cwd: tmp });
if (ff(['-version']).error) { console.log('ffmpeg が無いので飛ばします'); process.exit(0); }
ff(['-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100', '-t', '3',
  '-c:v', 'mpeg1video', '-b:v', '1500k', '-bf', '2', '-g', '12', '-c:a', 'mp2', '-ac', '2', '-f', 'mpeg', 'mpeg1.mpg']);
ff(['-f', 'lavfi', '-i', 'testsrc=size=352x240:rate=30000/1001', '-t', '2', '-c:v', 'mpeg2video', '-f', 'mpeg', 'mpeg2.mpg']);
const names = ['mpeg1.mpg', 'mpeg2.mpg'], data = names.map(n => fs.readFileSync(path.join(tmp, n)).toString('base64'));
if (shots) fs.mkdirSync(shots, { recursive: true });
const exe = process.env.QD_BROWSER || process.env.QD_CHROMIUM;
const browser = await chromium.launch({ ...(exe ? { executablePath: exe } : { channel: 'msedge' }), headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  page.on('console', m => { if (m.type() === 'error' && !/blob:/.test(m.text())) check('コンソールのエラー', false, m.text().slice(0, 200)); });
  await page.exposeFunction('__qdRead', i => data[i]);
  await page.addInitScript(names => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'MPEG', async *values() {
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
  // MPEG-1: 作り直して再生
  await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), names[0]);
  await page.waitForFunction(() => { const v = document.getElementById('view-video'); return v && v.videoWidth > 0; }, null, { timeout: 60000 });
  const v = await page.evaluate(() => { const e = document.getElementById('view-video'); return { w: e.videoWidth, h: e.videoHeight, d: e.duration, src: e.src.slice(0, 5) }; });
  check('MPEG-1 を MP4 にして再生できる (320 × 240)', v.w === 320 && v.h === 240 && v.src === 'blob:', v.w + ' × ' + v.h);
  check('長さ 3 秒', Math.abs(v.d - 3) < 0.3, String(v.d));
  // 1 秒の所のコマが真っ黒でない (testsrc の色の帯)
  const lum = await page.evaluate(async () => {
    const e = document.getElementById('view-video'); e.currentTime = 1; await new Promise(r => e.addEventListener('seeked', r, { once: true }));
    const c = document.createElement('canvas'); c.width = 32; c.height = 24; const g = c.getContext('2d'); g.drawImage(e, 0, 0, 32, 24);
    const d = g.getImageData(0, 0, 32, 24).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2];
    return s / (d.length / 4) / 3;
  });
  check('コマが描かれている', lum > 30, lum.toFixed(1));
  if (shots) await page.screenshot({ path: path.join(shots, 'mpeg1.png') });
  // MPEG-2: 作り直さない (案内か、ブラウザーの再生に任せる)
  await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), names[1]);
  await page.waitForTimeout(3000);
  const busy = await page.evaluate(() => /作り直しています/.test(document.getElementById('view-unsupported')?.textContent || ''));
  check('MPEG-2 は作り直さない', !busy);
} finally {
  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
if (errors.length) { console.log('失敗 ' + errors.length + ' 件'); process.exit(1); }
console.log('すべて ok');
