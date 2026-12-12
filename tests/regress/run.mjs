// 回帰試験: 見本を開いて画面を撮り、前の版と画素で比べる。
//   node tests/regress/run.mjs <Qolede0NNN.html> <出力フォルダ> [--only 名前,名前] [--recheck]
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
const oi = rest.indexOf('--only');
const only = oi >= 0 ? new Set(rest[oi + 1].split(',')) : null;
// 【追加 0.3393】--recheck: 撮った後 3 秒待ってもう 1 枚撮り、違えば「揺れ」として results.json と画面に出す (揺れる見本を見つけるため)
const recheck = rest.includes('--recheck');
const cfg = JSON.parse(fs.readFileSync(path.join(here, 'cases.json'), 'utf8'));
const base = path.resolve(here, cfg.base);
const html = path.resolve(htmlArg), out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// 【追加 0.3393】撮る前に、描き終わりを待つ: 書体の読み込み・画像の復号 (影の木の中も)・知らせ (トースト) が消えること・2 回の描画の枠。
// 0.2912 までは「続けて撮った 2 枚が同じ」だけを見ていて、tif・docx・rtf-big が回ごとに違った (改良案_0877 の F3)。
// 書体や画像の復号・Worker での描画の途中に 0.7 秒止まると、描き終わる前の画面で「落ち着いた」とみなした。
async function quiet(page) {
  await page.evaluate(async () => {
    const until = (p, ms) => Promise.race([p, new Promise(r => setTimeout(r, ms))]);
    try { await until(document.fonts.ready, 10000); } catch (e) { /* 書体を待てなくても撮る */ }
    const imgs = [];
    const walk = (root) => {
      for (const el of root.querySelectorAll('*')) {
        if (el.localName === 'img' && !el.complete) imgs.push(el);
        if (el.shadowRoot) walk(el.shadowRoot);
      }
    };
    walk(document);
    await until(Promise.all(imgs.map(i => i.decode().catch(() => null))), 10000);
    // 知らせ (トースト) は数秒で消えるので、出ている間は撮らない (エラーは results.json の errors に残る)
    const t0 = Date.now();
    while (Date.now() - t0 < 15000 && document.querySelector('#toast-container > *')) await new Promise(r => setTimeout(r, 250));
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  }).catch(() => null);
}
// 画面が落ち着くまで待つ (【変更 0.3393】続けて撮った 3 枚が同じになるまで。0.2912 までは 2 枚。最長 timeout)
async function settle(page, timeout = 30000) {
  const t0 = Date.now();
  let prev = null, same = 0;
  await sleep(800);
  while (Date.now() - t0 < timeout) {
    await quiet(page);
    const shot = await page.screenshot({ timeout: 15000, animations: 'disabled', caret: 'hide' });
    if (prev && Buffer.compare(prev, shot) === 0) { if (++same >= 2) return shot; } else same = 0;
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
      if (recheck) {
        await sleep(3000);
        const again = await settle(page);
        if (Buffer.compare(shot, again) !== 0) { note = '揺れ (3 秒後に撮り直すと違った。' + c.name + '-again.png)'; fs.writeFileSync(path.join(out, c.name + '-again.png'), again); }
      }
    } catch (e) { note = String(e && e.message || e).split('\n')[0]; }
    results[c.name] = { ms: Date.now() - t0, errors, note, version: await page.evaluate(() => document.getElementById('app-version')?.textContent).catch(() => null) };
    console.log(c.name.padEnd(16), (results[c.name].ms + 'ms').padStart(8), errors.length ? errors.length + ' errors' : '', note);
    await ctx.close();
  }
} finally { await browser.close(); }
fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ html: path.basename(html), results }, null, 2) + '\n');
process.exit(0);   // 読みかけで止まったファイルの読み込みを待たない
