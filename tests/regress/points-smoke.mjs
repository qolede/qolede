// 点群の表示の煙試験 (0.503): 点群のファイルを開き、回転・移動・拡大縮小・キー・色の切り替えを押して、エラーが出ないかを見る。
//   node tests/regress/points-smoke.mjs <Qolede0NNN.html か dist/index.html> <点群のフォルダ> [画面を撮るフォルダ]
// 点群のフォルダには terrain.las・terrain.laz・survey.csv・cube.ply などを置く (tests/fixtures/points の *.laz でも動く)。
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
// 【変更 0.1012】0.982 から表示の形のボタン (#text-mode-*) は操作盤の「整形 ▾」の中に入り、見えないまま押せなかった。押すのは要素の click() で行う
import { chromium } from 'playwright-core';

const html = process.argv[2], dir = process.argv[3], shots = process.argv[4];
const names = fs.readdirSync(dir).filter(n => /\.(las|laz|ply|pcd|ptx|obj|e57|xyz|pts|csv)$/i.test(n));
const data = names.map(n => fs.readFileSync(path.join(dir, n)).toString('base64'));
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch({ ...(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER } : { channel: 'msedge' }), headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const errors = [];
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text().slice(0, 200)); });
  await page.exposeFunction('__qdRead', i => data[i]);
  await page.addInitScript((names) => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'PC', async *values() {
      for (let i = 0; i < names.length; i++) yield { kind: 'file', name: names[i], getFile: async () => {
        const b = atob(await window.__qdRead(i)), u = new Uint8Array(b.length);
        for (let k = 0; k < b.length; k++) u[k] = b.charCodeAt(k);
        return new File([u], names[i], { lastModified: 0 });
      } };
    } });
  }, names);
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  const step = async (label, fn) => {
    const before = errors.length;
    try { await fn(); } catch (e) { errors.push(label + ': ' + String(e.message).split('\n')[0]); }
    await page.waitForTimeout(400);
    console.log((errors.length > before ? 'NG ' : 'ok ') + label);
  };
  const shot = async n => { if (shots) await page.screenshot({ path: path.join(shots, n + '.png') }); };
  await step('フォルダを開く', async () => { await page.locator('#folder-btn').first().click({ timeout: 3000 }); await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 }); });
  for (const n of names) {
    await step('開く ' + n, async () => {
      await page.evaluate(n => { window.EDelivViewer.jumpToFileName(n); }, n);
      await page.waitForFunction(() => { const v = document.getElementById('view-points'); return getComputedStyle(v).display !== 'none' && (v.querySelector('canvas.pv-canvas') || v.querySelector('.pv-msg-title')); }, null, { timeout: 60000 }).catch(() => {});
      await page.waitForTimeout(800);
      const t = await page.evaluate(() => { const v = document.getElementById('view-points'); return { disp: getComputedStyle(v).display, canvas: !!v.querySelector('canvas.pv-canvas'), msg: (v.querySelector('.pv-msg-title') || {}).textContent || '', info: (v.querySelector('.pv-info') || {}).textContent || '' }; });
      console.log('   ', n, JSON.stringify(t));
      if (/csv$/i.test(n)) return;
      if (!t.canvas) throw new Error('点群の画面が出ない: ' + t.msg);
      await shot(n.replace(/\W/g, '_') + '-1');
    });
  }
  for (const n of names.filter(n => /\.(csv|txt)$/i.test(n))) {
    await step('「点群」ボタン ' + n, async () => {
      await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), n);
      await page.waitForTimeout(1000);
      await page.evaluate(id => document.getElementById(id).click(), 'text-mode-points');
      await page.waitForSelector('#view-md canvas.pv-canvas', { timeout: 30000 });
      await page.waitForTimeout(800);
      const info = await page.evaluate(() => (document.querySelector('#view-md .pv-info') || {}).textContent || '');
      console.log('   ', n, info);
      if (!/テキスト/.test(info)) throw new Error('点群にならない: ' + info);
      await shot('csv-' + n.replace(/\W/g, '_'));
      await page.evaluate(id => document.getElementById(id).click(), 'text-mode-text');
    });
  }
  const first = names.find(n => /\.las$/i.test(n)) || names[0];
  await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), first);
  await page.waitForTimeout(2500);
  const box = await page.locator('#view-points canvas.pv-canvas').boundingBox({ timeout: 5000 }).catch(e => { console.log('canvas?', String(e.message).split(String.fromCharCode(10))[0]); return null; });
  if (box) {
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    await step('左ドラッグで回転', async () => { await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx + 150, cy - 60, { steps: 8 }); await page.mouse.up(); await shot('rot'); });
    await step('Shift+ドラッグで移動', async () => { await page.keyboard.down('Shift'); await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx + 80, cy + 40, { steps: 6 }); await page.mouse.up(); await page.keyboard.up('Shift'); await shot('pan'); });
    await step('ホイールで拡大', async () => { await page.mouse.move(cx, cy); await page.mouse.wheel(0, -300); await shot('zoom'); });
    await step('キー: 矢印・+ −・0・1・2', async () => { await page.locator('#view-points').focus(); for (const k of ['ArrowLeft', 'ArrowUp', 'Shift+ArrowRight', '+', '-', '1', '2', '0']) await page.keyboard.press(k); });
    await step('色: 高さ・強度・分類', async () => { for (const v of ['height', 'inten', 'class', 'rgb']) { await page.locator('.pv-tools select').first().selectOption(v); await page.waitForTimeout(200); await shot('color-' + v); } });
    await step('背景・全体・真上・X↔Y', async () => { for (const t of ['背景', '全体', '真上', '側面']) await page.locator('.pv-tools button', { hasText: t }).click(); await page.locator('.pv-tools input[type=checkbox]').check(); await shot('top-swap'); });
    await step('距離の測定 (2 点)', async () => {
      await page.locator('#view-points').focus(); await page.keyboard.press('0'); await page.keyboard.press('1');
      await page.locator('.pv-tools button', { hasText: '測定' }).click();
      await page.mouse.click(cx - 60, cy - 30); await page.waitForTimeout(300); await page.mouse.click(cx + 90, cy + 40); await page.waitForTimeout(500);
      const t = await page.locator('.pv-info').textContent();
      console.log('   ', t.split('m ・').slice(-3).join('m ・').slice(-90));
      if (!/距離/.test(t)) throw new Error('距離が出ない: ' + t);
      await shot('measure');
      await page.locator('.pv-tools button', { hasText: '測定' }).click();
    });
    await step('断面 (薄い板)', async () => {
      // 【変更 0.5161】選ぶ欄は中身で探す (測定の種類の欄が増えて nth(2) が測定の欄になり、選べずに時間切れになっていた)
      const cut = page.locator('.pv-tools select', { has: page.locator('option[value="-1"]') });
      await cut.selectOption('2');
      await page.locator('.pv-tools input[type=range]').fill('300');
      await page.waitForTimeout(500);
      const t = await page.locator('.pv-info').textContent();
      if (!/断面 高さ/.test(t)) throw new Error('断面の知らせが出ない: ' + t);
      await shot('section');
      await cut.selectOption('-1');
    });
    await step('地図 (第 IX 系で重ねる)', async () => {
      await page.locator('.pv-tools button', { hasText: '地図' }).click();
      await page.locator('.pv-tools select', { has: page.locator('option', { hasText: '系を選ぶ' }) }).selectOption('9');   // 系を選ぶ (【変更 0.5161】中身で探す)
      await page.waitForSelector('#view-points .pv-map-pts', { timeout: 10000 });
      await page.waitForTimeout(800);
      const t = await page.locator('.pv-info').textContent();
      console.log('   ', t.slice(-100));
      if (!/地図/.test(t)) throw new Error('地図の知らせが出ない: ' + t);
      await shot('map');
      await page.locator('.pv-tools button', { hasText: '地図' }).click();
    });
    await step('ツールバーのズーム', async () => { await page.locator('#tb-zoom-in').click().catch(() => {}); await page.locator('#tb-fit-both').click().catch(() => {}); });
    await step('← キーでファイル送り (画面の外)', async () => { await page.locator('#file-tree').focus().catch(() => {}); await page.keyboard.press('ArrowDown'); });
  }
} finally { await browser.close(); }
console.log(errors.length ? '\nエラー ' + errors.length + ' 件\n' + errors.join('\n') : '\nエラーなし');
