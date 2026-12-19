// 【追加 0.11002】AVI (Motion JPEG) の煙試験と、再生できない動画の方式の名前 (codecHint)。組み立てた HTML で
// Motion JPEG の AVI (音は PCM・IMA ADPCM・無し) を開き、MP4 に作り直して video 要素で再生できる (大きさ・長さ・音・絵が合う) こと、
// WMV・3GP (H.263) では入れ物と方式の名前が案内に出ることを確かめる。
//   node tests/regress/avi-smoke.mjs <Qolede0NNNN.html> [画面を撮るフォルダ]
// 見本は ffmpeg でその場で作る (ffmpeg が無ければ飛ばす)。ブラウザは Edge。QD_BROWSER に実行ファイルを指すと、それを使う。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], shots = process.argv[3];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-avi-'));
const ff = (args) => spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'quiet', '-y', ...args], { cwd: tmp });
if (ff(['-version']).error) { console.log('ffmpeg が無いので飛ばします'); process.exit(0); }
const src = (size, rate, t) => ['-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=${rate}:duration=${t}`];
const sine = (t, r = 48000) => ['-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=${r}:duration=${t}`];
// [名前, ffmpeg の引数, 期待する幅, 高さ, 長さ, 音があるか (案内を待つものは正規表現)]
const cases = [
  ['cam-pcm.avi', [...src('640x480', 30, 3), ...sine(3, 22050), '-c:v', 'mjpeg', '-q:v', '5', '-c:a', 'pcm_s16le', '-ac', '1', '-f', 'avi'], 640, 480, 3, true],
  ['cam-adpcm.avi', [...src('320x240', 15, 2), ...sine(2, 11025), '-c:v', 'mjpeg', '-q:v', '5', '-c:a', 'adpcm_ima_wav', '-ac', '1', '-f', 'avi'], 320, 240, 2, true],
  ['silent.avi', [...src('352x288', 10, 2), '-c:v', 'mjpeg', '-q:v', '5', '-f', 'avi'], 352, 288, 2, false],
  ['old.wmv', [...src('320x240', 25, 1), ...sine(1), '-c:v', 'wmv2', '-c:a', 'wmav2', '-f', 'asf'], 0, 0, 0, /ASF.*WMV|wmv2|WMV/i],
  ['phone.3gp', [...src('176x144', 15, 1), ...sine(1, 16000), '-c:v', 'h263', '-c:a', 'aac', '-ac', '1', '-f', '3gp'], 0, 0, 0, /3GP.*H\.263/],
];
for (const [n, a] of cases) ff([...a, n]);
for (const [n] of cases) if (!fs.existsSync(path.join(tmp, n))) { console.log('見本を作れませんでした ' + n); process.exit(1); }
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
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'AVI', async *values() {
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
    await page.waitForFunction(b => { const v = document.getElementById('view-video'); const u = document.getElementById('view-unsupported');
      return (v && v.src !== b && v.src.startsWith('blob:') && v.videoWidth > 0) || (u && u.offsetParent && /できません|作り直せなかった/.test(u.textContent || '')); }, before, { timeout: 90000 });
    if (audio instanceof RegExp) {
      // 名前は後から足される (FFmpeg の部品で調べる) ので、括弧が付くまで待つ
      await page.waitForFunction(() => /再生できません \(/.test(document.getElementById('view-unsupported').textContent || ''), null, { timeout: 30000 }).catch(() => {});
      const msg = await page.evaluate(() => document.getElementById('view-unsupported').textContent.trim().replace(/\s+/g, ' '));
      check(name + ' は方式の名前を案内', audio.test(msg), msg.slice(0, 160));
      continue;
    }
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
