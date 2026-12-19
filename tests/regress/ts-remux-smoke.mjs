// 【追加 0.10771】AVCHD・BD の MPEG-TS (.mts・.m2ts) を MP4 に詰め替える煙試験 (FFmpeg の部品と Worker、音はブラウザーの AudioEncoder)。
// 組み立てた HTML で、音が AC-3 (5.1ch・2ch)・E-AC-3・AAC・BD の LPCM・無しの .mts・.m2ts と、途中を壊したものを開き、
// video 要素で再生できる (大きさ・長さ・音・絵が合う) ことを確かめる。
//   node tests/regress/ts-remux-smoke.mjs <Qolede0NNN.html> [画面を撮るフォルダ]
// 見本は ffmpeg でその場で作る (ffmpeg が無ければ飛ばす)。ブラウザは Edge。QD_BROWSER に実行ファイルを指すと、それを使う。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], shots = process.argv[3];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-tsremux-'));
const ff = (args) => spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'quiet', '-y', ...args], { cwd: tmp });
if (ff(['-version']).error) { console.log('ffmpeg が無いので飛ばします'); process.exit(0); }
const src = (size, rate, t) => ['-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=${rate}:duration=${t}`];
const sine = t => ['-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${t}`];
// [名前, ffmpeg の引数, 期待する幅, 高さ, 長さ, 音があるか]
const h264 = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-g', '30'];
const m2ts = ['-f', 'mpegts', '-mpegts_m2ts_mode', '1'];
const cases = [
  ['avchd-51.MTS', [...src('640x360', '30000/1001', 3), '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=3', '-filter_complex', '[1:a]pan=5.1|c0=c0|c1=c0|c2=c0|c3=c0|c4=c0|c5=c0[a]', '-map', '0:v', '-map', '[a]', ...h264, '-c:a', 'ac3', '-b:a', '384k', ...m2ts], 640, 360, 3, true],
  ['avchd-2ch.mts', [...src('640x360', 25, 3), ...sine(3), ...h264, '-c:a', 'ac3', '-ac', '2', ...m2ts], 640, 360, 3, true],
  ['bd-eac3.m2ts', [...src('640x360', 24, 2), ...sine(2), ...h264, '-c:a', 'eac3', '-ac', '2', ...m2ts], 640, 360, 2, true],
  ['bd-lpcm.m2ts', [...src('640x360', 24, 2), ...sine(2), ...h264, '-c:a', 'pcm_bluray', '-ac', '2', ...m2ts], 640, 360, 2, true],
  ['aac.mts', [...src('640x360', 30, 2), ...sine(2), ...h264, '-c:a', 'aac', '-f', 'mpegts'], 640, 360, 2, true],
  ['silent.mts', [...src('640x360', 30, 2), ...h264, '-f', 'mpegts'], 640, 360, 2, false],
];
for (const [n, a] of cases) { const r = ff([...a, n]); if (r.status !== 0) throw new Error(n + ' を作れません'); }
// 途中が欠けた AVCHD (3 か所で区切りを 20 個ずつ抜き、1 か所は区切りの同期バイトを潰す)。0.10770 までの mediabunny は
// 同期バイト 1 つで全体を断った。壊れた所を飛ばして最後まで再生できること
{
  const b = fs.readFileSync(path.join(tmp, 'avchd-2ch.mts')), n = Math.floor(b.length / 192), keep = [];
  const cut = [0.3, 0.5, 0.7].map(f => Math.floor(n * f));
  for (let i = 0; i < n; i++) if (!cut.some(c => i >= c && i < c + 20)) keep.push(b.subarray(i * 192, i * 192 + 192));
  const out = Buffer.concat(keep);
  out[Math.floor(keep.length * 0.4) * 192 + 4] = 0x00;
  fs.writeFileSync(path.join(tmp, 'broken.mts'), out);
  cases.push(['broken.mts', null, 640, 360, 3, true]);
}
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
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'TS', async *values() {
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
    check(name + ' を MP4 にして再生できる', r.w === w && r.h === h, r.w + ' × ' + r.h + (r.note ? ' ' + r.note : ''));
    check(name + ' の長さ ' + dur + ' 秒', Math.abs(r.d - dur) < 0.3, String(r.d));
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
