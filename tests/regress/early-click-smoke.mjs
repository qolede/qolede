// 本体が動き出す前に押したボタンの煙試験 (0.1811): 起動画面の「電子成果品フォルダを開く」を、本体 (type="module") が動き出す前に
// 押しても捨てられず、その場で選ぶ画面 (showDirectoryPicker) が開き、選んだフォルダを本体が動き出してから読むこと。
// 取り消し・止められているとき・ZIP を開く・動き出した後に押すときも確かめる。
//   node tests/regress/early-click-smoke.mjs <Qolede0NNN.html か dist/index.html>
//   WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2];
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };

// mode: 'ok' は 2 件のフォルダを返す、'abort' は取り消し、'blocked' は止められている。early: 本体の前に押す。what: 'folder' か 'zip'
async function open(mode, early, what = 'folder') {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.addInitScript(([mode, early, what]) => {
    const T = window.__qd = { picker: 0, zipPicker: 0, clickedBeforeReady: null };
    window.showDirectoryPicker = () => {
      T.picker++;
      return new Promise((res, rej) => setTimeout(() => {
        if (mode === 'abort') rej(new DOMException('取り消し', 'AbortError'));
        else if (mode === 'blocked') rej(new DOMException('止められている', 'SecurityError'));
        else res({ kind: 'directory', name: '早押し工事', async *values() {
          for (let i = 0; i < 2; i++) yield { kind: 'file', name: 'memo' + i + '.txt', getFile: async () => new File(['メモ ' + i], 'memo' + i + '.txt', { lastModified: 0 }) };
        } });
      }, 200));
    };
    window.showOpenFilePicker = () => { T.zipPicker++; return Promise.reject(new DOMException('取り消し', 'AbortError')); };
    if (!early) return;
    // 起動画面の小さな仕掛け (landing.js) が動いた直後、本体より前に押す
    const mo = new MutationObserver(() => {
      if (!window.QdEarlyFolder || T.clickedBeforeReady !== null) return;
      T.clickedBeforeReady = !window.QdEarlyFolder.ready;
      document.getElementById(what === 'zip' ? 'zip-btn' : 'folder-btn').click();
      mo.disconnect();
    });
    mo.observe(document, { childList: true, subtree: true });
  }, [mode, early, what]);
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.waitForFunction(() => window.QdEarlyFolder && window.QdEarlyFolder.ready, null, { timeout: 30000 });
  return { ctx, page };
}
const state = (page) => page.evaluate(() => ({
  ...window.__qd,
  start: getComputedStyle(document.getElementById('start-screen')).display !== 'none',
  btn: document.getElementById('folder-btn').disabled,
  msg: document.getElementById('loading-status').textContent,
  tree: document.body.innerText.includes('memo1.txt'),
}));

try {
  {
    // 【0.1811】本体のスクリプトの外に置いた部品 (tools/pack-plugin.mjs): 呼ぶ名前と置き場がそろい、中身は src/vendor の文字と同じ
    const text = fs.readFileSync(html, 'utf8');
    const calls = new Set([...text.matchAll(/packText\("([^"]+)"\)/g)].map(m => m[1]));
    const blocks = new Map([...text.matchAll(/<script type="application\/octet-stream" id="qd-pack-([^"]+)">([^<]*)<\/script>/g)].map(m => [m[1], m[2]]));
    check('外に置いた部品: 呼ぶ名前と置き場がそろう', calls.size > 0 && calls.size === blocks.size && [...calls].every(n => blocks.has(n)), calls.size + ' / ' + blocks.size);
    const vendor = path.join(import.meta.dirname, '..', '..', 'src', 'vendor');
    const files = fs.readdirSync(vendor, { recursive: true }).map(String).filter(f => f.endsWith('.b64.txt'));
    const same = [...blocks].every(([n, b]) => { const f = files.find(x => path.basename(x).replace(/\.b64\.txt$/, '') === n); return !!f && fs.readFileSync(path.join(vendor, f), 'utf8') === b; });
    check('外に置いた部品: 中身が src/vendor と同じ', same);
    const mod = /<script type="module" async>([\s\S]*?)<\/script>/.exec(text);
    check('本体のスクリプトは 10 MB 未満', !!mod && mod[1].length < 10e6, mod ? (mod[1].length / 1e6).toFixed(1) + ' MB' : '');
  }
  {
    const { ctx, page } = await open('ok', true);
    await page.waitForFunction(() => document.body.innerText.includes('memo1.txt'), null, { timeout: 15000 }).catch(() => {});
    const s = await state(page);
    check('早押し: 本体の前に押せた', s.clickedBeforeReady === true);
    check('早押し: 選ぶ画面を 1 回だけ開く', s.picker === 1, String(s.picker));
    check('早押し: 選んだフォルダを読む', s.tree && !s.start);
    await ctx.close();
  }
  {
    const { ctx, page } = await open('abort', true);
    await page.waitForTimeout(800);
    const s = await state(page);
    check('早押しの取り消し: 本体の前に押せた', s.clickedBeforeReady === true);
    check('早押しの取り消し: ボタンが戻る', s.btn === false && s.start, JSON.stringify(s));
    check('早押しの取り消し: 知らせを残さない', s.msg === '', s.msg);
    await ctx.close();
  }
  {
    const { ctx, page } = await open('blocked', true);
    await page.waitForTimeout(800);
    const s = await state(page);
    check('早押しで止められている: 別の方法の案内', /別の方法で選べます/.test(s.msg), s.msg);
    check('早押しで止められている: ボタンが戻る', s.btn === false);
    await ctx.close();
  }
  {
    const { ctx, page } = await open('ok', true, 'zip');
    await page.waitForTimeout(800);
    const s = await state(page);
    check('ZIP の早押し: 本体が動き出してから ZIP を選ぶ画面を開く', s.clickedBeforeReady === true && s.zipPicker === 1, JSON.stringify(s));
    check('ZIP の早押し: フォルダの選ぶ画面は開かない', s.picker === 0);
    await ctx.close();
  }
  {
    const { ctx, page } = await open('ok', false);
    await page.locator('#folder-btn').first().click({ timeout: 3000 });
    await page.waitForFunction(() => document.body.innerText.includes('memo1.txt'), null, { timeout: 15000 }).catch(() => {});
    const s = await state(page);
    check('動き出した後に押す: 選ぶ画面を 1 回だけ開く', s.picker === 1, String(s.picker));
    check('動き出した後に押す: 選んだフォルダを読む', s.tree && !s.start);
    await ctx.close();
  }
} finally {
  await browser.close();
}
console.log(errors.length ? 'エラー ' + errors.length + ' 件' : 'エラーなし');
process.exit(errors.length ? 1 : 0);
