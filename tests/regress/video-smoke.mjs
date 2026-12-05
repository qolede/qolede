// 動画の表示の煙試験 (0.525): Edge の MediaRecorder で短い MP4 (H.264) と WebM を作って開き、再生・キー・一覧の縮小画像・
// 再生できない形式の案内・次のファイルへ移ったときに止まることを確かめる。見本のファイルは要らない。
//   node tests/regress/video-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], shots = process.argv[3];
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.addInitScript(() => {
    // 色の違う 3 秒の動画を録る。mime が録れなければ null
    const rec = mime => new Promise(resolve => {
      if (!MediaRecorder.isTypeSupported(mime)) { resolve(null); return; }
      const c = document.createElement('canvas'); c.width = 320; c.height = 180;
      const g = c.getContext('2d'), mr = new MediaRecorder(c.captureStream(15), { mimeType: mime }), parts = [];
      mr.ondataavailable = e => parts.push(e.data);
      mr.onstop = () => resolve(new Blob(parts, { type: mime }));
      const t0 = performance.now();
      mr.start();
      const tick = () => {
        const t = performance.now() - t0;
        g.fillStyle = 'hsl(' + (t / 8) + ',80%,50%)'; g.fillRect(0, 0, 320, 180);
        g.fillStyle = '#fff'; g.font = '40px sans-serif'; g.fillText((t / 1000).toFixed(1), 110, 105);
        if (t < 3000) setTimeout(tick, 60); else mr.stop();
      };
      tick();
    });
    window.showDirectoryPicker = async () => {
      const files = [];
      const mp4 = await rec('video/mp4;codecs=avc1.42E01E');
      if (mp4) files.push(new File([mp4], 'a-site.mp4', { lastModified: 0 }));
      window.__hasMp4 = !!mp4;
      files.push(new File([await rec('video/webm;codecs=vp8')], 'b-site.webm', { lastModified: 0 }));
      files.push(new File([new Uint8Array(4096).fill(7)], 'c-old.wmv', { lastModified: 0 }));
      files.push(new File(['hello'], 'd-note.txt', { lastModified: 0 }));
      return { kind: 'directory', name: 'PC', async *values() { for (const f of files) yield { kind: 'file', name: f.name, getFile: async () => f }; } };
    };
  });
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  check('H.264 の MP4 を録れた', await page.evaluate(() => window.__hasMp4));
  const state = () => page.evaluate(() => {
    const v = document.getElementById('view-video');
    return { disp: getComputedStyle(v).display, src: !!v.getAttribute('src'), w: v.videoWidth, dur: v.duration, paused: v.paused, t: v.currentTime,
      msg: getComputedStyle(document.getElementById('view-unsupported')).display !== 'none' ? document.getElementById('unsupported-main').textContent : '',
      sb: (document.getElementById('statusbar') || {}).textContent || '', name: window.EDelivViewer.state ? '' : '' };
  });
  const open = async n => { await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), n); await page.waitForTimeout(900); };
  const shot = async n => { if (shots) await page.screenshot({ path: path.join(shots, n + '.png') }); };

  for (const n of ['a-site.mp4', 'b-site.webm']) {
    await open(n);
    const s = await state();
    check('開く ' + n, s.disp !== 'none' && s.w === 320 && !s.msg, JSON.stringify({ w: s.w, dur: s.dur }));
    check('自動では再生しない ' + n, s.paused);
    check('状態の欄に映像の大きさ ' + n, /320 × 180/.test(s.sb));
    await shot(n.replace(/\W/g, '_'));
  }
  await open('a-site.mp4');
  await page.evaluate(() => document.getElementById('view-video').play());
  await page.waitForTimeout(700);
  let s = await state();
  check('再生が進む', !s.paused && s.t > 0, 't=' + s.t);
  await page.locator('#view-video').focus();
  await page.evaluate(() => document.getElementById('view-video').pause());
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(400);
  s = await state();
  check('フォーカス中の → でファイルが変わらない', s.src && s.w === 320);
  await page.keyboard.press('Escape');
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(900);
  s = await state();
  check('Esc の後の → で次のファイルへ', s.w === 320 && /webm/i.test(s.sb), s.sb.slice(0, 60));
  await open('c-old.wmv');
  s = await state();
  check('再生できない形式は案内', /再生できません/.test(s.msg) && s.disp === 'none', s.msg.slice(0, 30));
  await shot('wmv');
  await open('a-site.mp4');
  await page.evaluate(() => document.getElementById('view-video').play());
  await page.waitForTimeout(300);
  await open('d-note.txt');
  s = await state();
  check('別のファイルへ移ると止まって手放す', !s.src && s.disp === 'none');
  await page.evaluate(() => window.EDelivViewer.jumpToFileName('PC'));
  await page.waitForTimeout(300);
  await page.locator('#tree-root, #file-tree [data-id="root"], #file-tree .tree-item').first().click({ timeout: 3000 }).catch(() => {});
  await page.waitForTimeout(3000);
  const th = await page.evaluate(() => [...document.querySelectorAll('#gallery-container .gallery-item')].map(g => {
    const c = g.querySelector('canvas'); return { t: g.textContent.trim().slice(0, 16), cw: c ? c.width : 0, icon: !!g.querySelector('.qi-video') };
  }));
  console.log('   一覧', JSON.stringify(th));
  check('一覧に動画の縮小画像', th.filter(x => x.cw > 0 && /mp4|webm/.test(x.t)).length === 2 && th.filter(x => x.icon).length === 1);
  await shot('gallery');
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて通りました');
process.exit(errors.length ? 1 : 0);
