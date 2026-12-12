// 【追加 0.3441】MPEG-2 の動画の煙試験: 組み立てた HTML で MPEG-2 の .mpg・.vob・.m2v (音は MP2・AC-3・LPCM・無し、4:2:2、飛び越し走査、
// 16:9) を開き、MP4 に作り直して video 要素で再生できる (大きさ・長さ・音・絵が合う) ことを確かめる。
//   node tests/regress/mpeg2-smoke.mjs <Qolede0NNN.html> [画面を撮るフォルダ]
// 見本は ffmpeg でその場で作る (ffmpeg が無ければ飛ばす)。ブラウザは Edge。QD_BROWSER に実行ファイルを指すと、それを使う。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], shots = process.argv[3];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-mpeg2-'));
const ff = (args) => spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'quiet', '-y', ...args], { cwd: tmp });
if (ff(['-version']).error) { console.log('ffmpeg が無いので飛ばします'); process.exit(0); }
const src = (size, rate, t) => ['-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=${rate}:duration=${t}`];
const sine = t => ['-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${t}`];
// [名前, ffmpeg の引数, 期待する幅, 高さ, 長さ, 音があるか]
const cases = [
  ['dvd-mp2.mpg', [...src('720x480', '30000/1001', 3), ...sine(3), '-c:v', 'mpeg2video', '-b:v', '6M', '-bf', '2', '-g', '15', '-aspect', '16:9', '-c:a', 'mp2', '-b:a', '192k', '-f', 'vob'], 720, 480, 3, true],
  ['dvd-ac3.vob', [...src('720x480', '30000/1001', 3), ...sine(3), '-c:v', 'mpeg2video', '-b:v', '6M', '-bf', '2', '-c:a', 'ac3', '-b:a', '192k', '-ac', '2', '-f', 'vob'], 720, 480, 3, true],
  ['pal-lpcm.mpg', [...src('720x576', 25, 2), ...sine(2), '-c:v', 'mpeg2video', '-flags', '+ilme+ildct', '-top', '1', '-b:v', '6M', '-c:a', 'pcm_s16be', '-ac', '2', '-f', 'vob'], 720, 576, 2, true],
  ['yuv422.mpg', [...src('352x288', 25, 2), '-c:v', 'mpeg2video', '-pix_fmt', 'yuv422p', '-b:v', '3M', '-f', 'mpeg'], 352, 288, 2, false],
  ['raw.m2v', [...src('640x360', 25, 2), '-c:v', 'mpeg2video', '-f', 'mpeg2video'], 640, 360, 2, false],
];
for (const [n, a] of cases) ff([...a, n]);
const names = cases.map(c => c[0]), data = names.map(n => fs.readFileSync(path.join(tmp, n)).toString('base64'));
if (shots) fs.mkdirSync(shots, { recursive: true });
const exe = process.env.QD_BROWSER || process.env.QD_CHROMIUM;
const browser = await chromium.launch({ ...(exe ? { executablePath: exe } : { channel: 'msedge' }), headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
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
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'MPEG2', async *values() {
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
  for (const [name, , w, h, dur, audio] of cases) {
    const before = await page.evaluate(() => document.getElementById('view-video')?.src || '');
    await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), name);
    // 前のファイルの動画のままを測らないよう、video の src が替わって絵が出るまで待つ
    await page.waitForFunction(b => { const v = document.getElementById('view-video'); const u = document.getElementById('view-unsupported');
      return (v && v.src !== b && v.src.startsWith('blob:') && v.videoWidth > 0) || /できません|作り直せなかった/.test(u?.textContent || ''); }, before, { timeout: 90000 });
    const r = await page.evaluate(async () => {
      const e = document.getElementById('view-video');
      e.muted = true; e.currentTime = 1; await new Promise(res => e.addEventListener('seeked', res, { once: true }));
      const c = document.createElement('canvas'); c.width = 64; c.height = 36; const g = c.getContext('2d'); g.drawImage(e, 0, 0, 64, 36);
      const d = g.getImageData(0, 0, 64, 36).data; let s = 0, sat = 0;
      for (let i = 0; i < d.length; i += 4) { s += d[i] + d[i + 1] + d[i + 2]; sat += Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]); }
      e.currentTime = 0; await e.play().catch(() => {}); await new Promise(res => setTimeout(res, 1200)); e.pause();
      const u = document.getElementById('view-unsupported'); const note = u && u.offsetParent ? u.textContent.trim() : '';
      return { w: e.videoWidth, h: e.videoHeight, d: e.duration, lum: s / (d.length / 4) / 3, sat: sat / (d.length / 4), audio: e.webkitAudioDecodedByteCount || 0, note: note.slice(0, 120) };
    });
    // 16:9 の DVD は、見せる幅が広がる (画素の縦横比)
    const wide = name === 'dvd-mp2.mpg';
    check(name + ' を MP4 にして再生できる', wide ? r.h === h && r.w > 820 : r.w === w && r.h === h, r.w + ' × ' + r.h + (r.note ? ' ' + r.note : ''));
    check(name + ' の長さ ' + dur + ' 秒', Math.abs(r.d - dur) < 0.25, String(r.d));
    check(name + ' の絵が描かれている (色がある)', r.lum > 30 && r.sat > 20, r.lum.toFixed(1) + '・' + r.sat.toFixed(1));
    check(name + (audio ? ' の音が鳴る' : ' は音なし'), audio ? r.audio > 0 : r.audio === 0, String(r.audio));
    if (shots) await page.screenshot({ path: path.join(shots, name.replace(/\W/g, '_') + '.png') });
  }
} finally {
  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
if (errors.length) { console.log('失敗 ' + errors.length + ' 件'); process.exit(1); }
console.log('すべて ok');
