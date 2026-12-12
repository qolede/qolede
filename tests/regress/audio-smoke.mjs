// 音声の表示の煙試験 (0.740): 短い WAVE (2 秒の正弦波) をその場で作って開き、再生・キー・状態の欄の長さ・一覧の波形とアイコン (0.2241)・
// 再生できない中身の案内・次のファイルへ移ったときに止まることを確かめる。見本のファイルは要らない。
//   node tests/regress/audio-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], shots = process.argv[3];
if (shots) fs.mkdirSync(shots, { recursive: true });

// 16 bit・モノラル・8 kHz の WAVE
function makeWav(sec, hz) {
  const rate = 8000, n = Math.round(sec * rate), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(2 * Math.PI * hz * i / rate) * 8000), 44 + i * 2);
  return b;
}
const files = [
  { name: 'a-打合せ.wav', b64: makeWav(2, 440).toString('base64') },
  { name: 'b-broken.mp3', b64: Buffer.alloc(4096, 7).toString('base64') },
  { name: 'c-note.txt', b64: Buffer.from('hello').toString('base64') }
];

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
      const list = files.map(f => {
        const s = atob(f.b64), u = new Uint8Array(s.length);
        for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
        return new File([u], f.name, { lastModified: 0 });
      });
      return { kind: 'directory', name: 'PC', async *values() { for (const f of list) yield { kind: 'file', name: f.name, getFile: async () => f }; } };
    };
  }, files);
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  const state = () => page.evaluate(() => {
    const a = document.getElementById('view-audio-player');
    return { disp: getComputedStyle(document.getElementById('view-audio')).display, src: !!a.getAttribute('src'), dur: a.duration, paused: a.paused, t: a.currentTime,
      name: document.getElementById('view-audio-name').textContent,
      msg: getComputedStyle(document.getElementById('view-unsupported')).display !== 'none' ? document.getElementById('unsupported-main').textContent : '',
      sb: (document.getElementById('statusbar') || {}).textContent || '' };
  });
  const open = async n => { await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), n); await page.waitForTimeout(900); };
  const shot = async n => { if (shots) await page.screenshot({ path: path.join(shots, n + '.png') }); };

  await open('a-打合せ.wav');
  await page.waitForFunction(() => isFinite(document.getElementById('view-audio-player').duration), null, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(200);
  let s = await state();
  check('WAVE を開く', s.disp !== 'none' && Math.abs(s.dur - 2) < 0.05 && !s.msg && s.name === 'a-打合せ.wav', JSON.stringify({ disp: s.disp, dur: s.dur }));
  check('自動では再生しない', s.paused);
  // 【変更 0.2261】種類は中身で見分けた名前 (WAVE。delivery/format-id) が出る。見分ける前は拡張子の名前 (音声 (WAVE))。どちらでもよい
  check('状態の欄に種類と長さ', /音声 \(WAVE\)|種類\s+WAVE/.test(s.sb) && /長さ\s*0:02/.test(s.sb), s.sb.slice(0, 80));
  await shot('wav');
  await page.evaluate(() => document.getElementById('view-audio-player').play());
  await page.waitForFunction(() => document.getElementById('view-audio-player').currentTime > 0, null, { timeout: 5000 }).catch(() => {});
  s = await state();
  check('再生が進む', !s.paused && s.t > 0, 't=' + s.t);
  await page.locator('#view-audio-player').focus();
  await page.evaluate(() => document.getElementById('view-audio-player').pause());
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(400);
  s = await state();
  check('フォーカス中の → でファイルが変わらない', s.src && s.name === 'a-打合せ.wav');
  await page.keyboard.press('Escape');
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => getComputedStyle(document.getElementById('view-unsupported')).display !== 'none', null, { timeout: 8000 }).catch(() => {});
  s = await state();
  check('Esc の後の → で次のファイルへ (再生できない中身は案内)', /再生できません/.test(s.msg) && /WAVE.*MP3/.test(s.msg) && s.disp === 'none', s.msg.slice(0, 40));
  await shot('broken-mp3');
  await open('a-打合せ.wav');
  await page.evaluate(() => document.getElementById('view-audio-player').play());
  await page.waitForTimeout(300);
  await open('c-note.txt');
  s = await state();
  check('別のファイルへ移ると止まって手放す', !s.src && s.disp === 'none');
  await page.evaluate(() => window.EDelivViewer.jumpToFileName('PC'));
  await page.waitForTimeout(300);
  await page.locator('#tree-root, #file-tree [data-id="root"], #file-tree .tree-item').first().click({ timeout: 3000 }).catch(() => {});
  // 【変更 0.2241】WAVE は一覧に波形の縮小画像 (shell/thumb-extra)、読めない中身 (壊れた MP3) は今までどおり音声のアイコン
  await page.waitForFunction(() => document.querySelectorAll('#gallery-container .gallery-item .qi-audio').length >= 1 &&
    [...document.querySelectorAll('#gallery-container canvas')].some(c => c.__renderedPx || c.classList.contains('qd-thumb-frozen')), null, { timeout: 8000 }).catch(() => {});
  const th = await page.evaluate(() => [...document.querySelectorAll('#gallery-container .gallery-item')].map(g => { const c = g.querySelector('canvas'); return { t: g.textContent.trim().slice(0, 16), icon: !!g.querySelector('.qi-audio'), wave: !!(c && (c.__renderedPx || c.classList.contains('qd-thumb-frozen'))) }; }));
  console.log('   一覧', JSON.stringify(th));
  check('一覧の WAVE に波形・壊れた MP3 に音声のアイコン', th.some(x => /^a-/.test(x.t) && x.wave) && th.some(x => /^b-/.test(x.t) && x.icon));
  await shot('gallery');
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて通りました');
process.exit(errors.length ? 1 : 0);
