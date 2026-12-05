// 回帰試験: 見本を開いて画面を撮り、前の版と画素で比べる。
//   node tests/regress/run.mjs <Qolede0NNN.html> <出力フォルダ> [--only 名前,名前]
//   node tests/regress/compare.mjs <基準の出力フォルダ> <比べる出力フォルダ>
// ブラウザはこの PC の Edge (playwright-core の channel: 'msedge')。外への通信は止める。
// フォルダ選択 (showDirectoryPicker) を差し替え、cases.json のファイルだけが入ったフォルダを開かせる。
// 起動画面の背景は「動きを抑える」設定で 1 枚だけ描かせて止める。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const [htmlArg, outArg, ...rest] = process.argv.slice(2);
if (!htmlArg || !outArg) { console.error('usage: node tests/regress/run.mjs <html> <outdir> [--only a,b]'); process.exit(1); }
const only = rest[0] === '--only' ? new Set(rest[1].split(',')) : null;
const cfg = JSON.parse(fs.readFileSync(path.join(here, 'cases.json'), 'utf8'));
const base = path.resolve(here, cfg.base);
const html = path.resolve(htmlArg), out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// 画面が落ち着くまで待つ (続けて撮った 2 枚が同じになるまで。最長 timeout)
async function settle(page, timeout = 30000) {
  const t0 = Date.now();
  let prev = null;
  await sleep(800);
  while (Date.now() - t0 < timeout) {
    const shot = await page.screenshot({ timeout: 15000 });
    if (prev && Buffer.compare(prev, shot) === 0) return shot;
    prev = shot;
    await sleep(700);
  }
  return prev;
}

const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
// --only のときは、前に撮った分の結果を残して足す
let results = {};
if (only) try { results = JSON.parse(fs.readFileSync(path.join(out, 'results.json'), 'utf8')).results; } catch (e) { /* 初めて */ }
try {
  for (const c of cfg.cases) {
    if (only && !only.has(c.name)) continue;
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', locale: 'ja-JP', timezoneId: 'Asia/Tokyo', deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
    await ctx.route(/^https?:/, r => r.abort());
    const files = (c.files || []).map(f => path.resolve(base, f));
    // OneDrive でクラウドにしか無いファイルは、読むと取り寄せが終わるまで止まることがある。先に読んでおき、
    // 20 秒で読めなければその件は飛ばす。
    let data;
    try {
      data = await Promise.all(files.map(f => Promise.race([fs.promises.readFile(f),
        sleep(20000).then(() => { throw new Error('読めない (OneDrive のクラウドだけにある?): ' + f); })])));
    } catch (e) {
      results[c.name] = { ms: 0, errors: [], note: e.message, version: null };
      console.log(c.name.padEnd(16), 'skip', e.message);
      await ctx.close();
      continue;
    }
    await page.exposeFunction('__qdRead', (i) => data[i].toString('base64'));
    // 【追加 0.758】設定を変えた場面を撮る: QD_LOCALSTORAGE='{"edeliv-viewer-jww-color":"screen"}' のように、開く前に localStorage へ入れる
    if (process.env.QD_LOCALSTORAGE) {
      await page.addInitScript((kv) => { for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, v); }, JSON.parse(process.env.QD_LOCALSTORAGE));
    }
    await page.addInitScript((names) => {
      window.showDirectoryPicker = async () => ({
        kind: 'directory', name: 'REGRESS',
        async *values() {
          for (let i = 0; i < names.length; i++) {
            const name = names[i];
            yield { kind: 'file', name, getFile: async () => {
              const b64 = await window.__qdRead(i);
              const bin = atob(b64), u8 = new Uint8Array(bin.length);
              for (let k = 0; k < bin.length; k++) u8[k] = bin.charCodeAt(k);
              return new File([u8], name, { lastModified: 0 });
            } };
          }
        }
      });
    }, files.map(f => path.basename(f)));
    const t0 = Date.now();
    let note = '';
    try {
      await page.goto(pathToFileURL(html).href, { waitUntil: 'load', timeout: 60000 });
      if (!c.start) {
        await page.locator('#folder-btn').click();
        await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 60000 });
        if (c.open) {
          await sleep(500);
          await page.evaluate((n) => { window.EDelivViewer.jumpToFileName(n); }, path.basename(files[0]));
        }
      }
      const shot = await settle(page);
      fs.writeFileSync(path.join(out, c.name + '.png'), shot);
    } catch (e) { note = String(e && e.message || e).split('\n')[0]; }
    results[c.name] = { ms: Date.now() - t0, errors, note, version: await page.evaluate(() => document.getElementById('app-version')?.textContent).catch(() => null) };
    console.log(c.name.padEnd(16), (results[c.name].ms + 'ms').padStart(8), errors.length ? errors.length + ' errors' : '', note);
    await ctx.close();
  }
} finally { await browser.close(); }
fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ html: path.basename(html), results }, null, 2) + '\n');
process.exit(0);   // 読みかけで止まったファイルの読み込みを待たない
