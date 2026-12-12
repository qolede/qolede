// 【追加 0.1713】MPEG-1 の .mpg の煙試験: 組み立てた HTML で .mpg (MPEG-1 の映像と MP2 の音、B コマあり) を開き、MP4 に作り直して
// video 要素で再生できる (大きさ・長さが合う) ことを確かめる。【変更 0.3461】MPEG-2 の .mpg も (別の部品で) 作り直す。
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
// 【追加 0.1714】作り直しに時間のかかる長めの MPEG-1 (順番待ちの確かめ。27 回目のレビューの R1)
ff(['-f', 'lavfi', '-i', 'testsrc=size=640x480:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=44100', '-t', '12',
  '-c:v', 'mpeg1video', '-b:v', '3000k', '-bf', '2', '-c:a', 'mp2', '-ac', '2', '-f', 'mpeg', 'long.mpg']);
const names = ['mpeg1.mpg', 'mpeg2.mpg', 'long.mpg'], data = names.map(n => fs.readFileSync(path.join(tmp, n)).toString('base64'));
if (shots) fs.mkdirSync(shots, { recursive: true });
const exe = process.env.QD_BROWSER || process.env.QD_CHROMIUM;
const browser = await chromium.launch({ ...(exe ? { executablePath: exe } : { channel: 'msedge' }), headless: true });
const errors = [];
// 【追加 0.1714】noAudio: 音を符号化できないブラウザーのふり (AudioEncoder が断る)。音は読んで捨て、映像だけの MP4 にする (27 回目のレビューの R2)
// slowFeed: 読みを待たせて、前の作り直し (長い動画の 1 MB の区切り) がファイルを読む途中のまま、次の作り直し (短い動画を丸ごと 1 度に読む)
// が始まって読む途中になる形を必ず作る。前のものが先に目を覚まし、0.1713 では次のものの部品の状態に書き込んで放した (R1)
async function openPage(noAudio, slowFeed = null) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  page.on('console', m => { if (m.type() === 'error' && !/blob:/.test(m.text())) check('コンソールのエラー', false, m.text().slice(0, 200)); });
  await page.exposeFunction('__qdRead', i => data[i]);
  if (slowFeed) await page.addInitScript(wait => {
    const ab = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = async function () { const ms = wait[this.size]; if (ms) await new Promise(r => setTimeout(r, ms)); return ab.call(this); };
  }, slowFeed);
  if (noAudio) await page.addInitScript(() => { if (window.AudioEncoder) window.AudioEncoder.isConfigSupported = async config => ({ supported: false, config }); });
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
  return page;
}
const videoOf = page => page.evaluate(() => { const e = document.getElementById('view-video'); return { w: e.videoWidth, h: e.videoHeight, d: e.duration, src: e.src.slice(0, 5) }; });
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const len0 = Buffer.from(data[0], 'base64').length;
  const page = await openPage(false, len0 > 1 << 20 ? null : { [1 << 20]: 2500, [len0]: 3000 });
  // 【追加 0.1714】長い MPEG-1 の作り直しの途中で、別の MPEG-1 へ移る。後のものが前のものに邪魔されず最後まで作り直せる (R1)
  await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), names[2]);
  await page.waitForFunction(() => /作り直しています/.test(document.getElementById('view-unsupported')?.textContent || ''), null, { timeout: 30000 });
  await page.waitForTimeout(800);
  // MPEG-1: 作り直して再生
  await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), names[0]);
  await page.waitForFunction(() => { const v = document.getElementById('view-video'); return v && v.videoWidth > 0 || /できません|作り直せ/.test(document.getElementById('view-unsupported')?.textContent || ''); }, null, { timeout: 60000 });
  const v = await videoOf(page);
  check('MPEG-1 を MP4 にして再生できる (320 × 240)', v.w === 320 && v.h === 240 && v.src === 'blob:', v.w + ' × ' + v.h);
  check('長さ 3 秒', Math.abs(v.d - 3) < 0.3, String(v.d));
  // 1 秒の所のコマが真っ黒でない (testsrc の色の帯)
  const lum = !v.w ? 0 : await page.evaluate(async () => {   // 【変更 0.1714】作り直せなかったときは待たない (seeked が来ず止まった)
    const e = document.getElementById('view-video'); e.currentTime = 1; await new Promise(r => e.addEventListener('seeked', r, { once: true }));
    const c = document.createElement('canvas'); c.width = 32; c.height = 24; const g = c.getContext('2d'); g.drawImage(e, 0, 0, 32, 24);
    const d = g.getImageData(0, 0, 32, 24).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2];
    return s / (d.length / 4) / 3;
  });
  check('コマが描かれている', lum > 30, lum.toFixed(1));
  if (shots) await page.screenshot({ path: path.join(shots, 'mpeg1.png') });
  // 【変更 0.3461】MPEG-2 は MPEG-1 の部品ではなく、MPEG-2 の部品 (formats/media/mpeg2) で作り直す (くわしくは mpeg2-smoke.mjs)
  await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), names[1]);
  await page.waitForFunction(() => { const v = document.getElementById('view-video'); return v && v.videoWidth === 352 || /できません|作り直せなかった/.test(document.getElementById('view-unsupported')?.textContent || ''); }, null, { timeout: 60000 });
  const v3 = await videoOf(page);
  check('MPEG-2 も MP4 にして再生できる (352 × 240)', v3.w === 352 && v3.h === 240, v3.w + ' × ' + v3.h);
  // 【追加 0.1714】音を符号化できないとき: 音は読んで捨て、映像だけで最後まで作り直す (R2)
  const p2 = await openPage(true);
  await p2.evaluate(n => window.EDelivViewer.jumpToFileName(n), names[0]);
  await p2.waitForFunction(() => { const v = document.getElementById('view-video'); return v && v.videoWidth > 0 || /できません|作り直せ/.test(document.getElementById('view-unsupported')?.textContent || ''); }, null, { timeout: 60000 });
  const v2 = await videoOf(p2);
  check('音を符号化できなくても MPEG-1 を MP4 にして再生できる', v2.w === 320 && v2.h === 240 && Math.abs(v2.d - 3) < 0.3, v2.w + ' × ' + v2.h + '・' + v2.d);
  const toast = await p2.evaluate(() => document.body.textContent.includes('無音で再生します'));
  check('音を省いた知らせ', toast);
} finally {
  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
if (errors.length) { console.log('失敗 ' + errors.length + ' 件'); process.exit(1); }
console.log('すべて ok');
