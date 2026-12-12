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

// 【0.3361】落とし工事/memo1.txt・memo2.txt の入った ZIP
const ZIP_B64 = 'UEsDBBQAAAgAAL0WjF0YG1GhBgAAAAYAAAAZAAAA6JC944Go44GX5bel5LqLL21lbW8xLnR4dOODoeODolBLAwQUAAAIAAC9FoxdQHcYCQcAAAAHAAAAGQAAAOiQveOBqOOBl+W3peS6iy9tZW1vMi50eHTjg6Hjg6IyUEsBAhQDFAAACAAAvRaMXRgbUaEGAAAABgAAABkAAAAAAAAAAAAAAIABAAAAAOiQveOBqOOBl+W3peS6iy9tZW1vMS50eHRQSwECFAMUAAAIAAC9FoxdQHcYCQcAAAAHAAAAGQAAAAAAAAAAAAAAgAE9AAAA6JC944Go44GX5bel5LqLL21lbW8yLnR4dFBLBQYAAAAAAgACAI4AAAB7AAAAAAA=';
// mode: 'ok' は 2 件のフォルダを返す、'abort' は取り消し、'blocked' は止められている。early: 本体の前に押す。what: 'folder' か 'zip'
async function open(mode, early, what = 'folder') {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.addInitScript(([mode, early, what, ZIP_B64]) => {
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
    // 起動画面の小さな仕掛け (landing.ts) が動いた直後、本体より前に押す
    const mo = new MutationObserver(() => {
      if (!window.QdEarlyFolder || T.clickedBeforeReady !== null) return;
      T.clickedBeforeReady = !window.QdEarlyFolder.ready;
      if (what === 'drop' || what === 'drop2') {
        // 【0.3361】本体より前に ZIP を起動画面へ落とす (what が drop2 なら 2 つ落とす)
        const bin = atob(ZIP_B64), u = new Uint8Array(bin.length);
        for (let k = 0; k < bin.length; k++) u[k] = bin.charCodeAt(k);
        const dt = new DataTransfer();
        dt.items.add(new File([u], '落とし工事.zip', { type: 'application/zip' }));
        if (what === 'drop2') dt.items.add(new File([u], '二つ目.zip', { type: 'application/zip' }));
        const ev = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt });
        document.getElementById('start-screen').dispatchEvent(ev);
        T.dropPrevented = ev.defaultPrevented;
      } else document.getElementById(what === 'zip' ? 'zip-btn' : 'folder-btn').click();
      mo.disconnect();
    });
    mo.observe(document, { childList: true, subtree: true });
  }, [mode, early, what, ZIP_B64]);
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
    const { ctx, page } = await open('ok', true, 'drop');
    await page.waitForFunction(() => /落とし工事[\s\S]*\(2\)/.test(document.getElementById('file-tree')?.textContent || ''), null, { timeout: 15000 }).catch(() => {});
    const s = await state(page);
    const files = await page.evaluate(() => /落とし工事[\s\S]*\(2\)/.test(document.getElementById('file-tree')?.textContent || ''));
    check('ZIP の早落とし: 本体の前に落とせた', s.clickedBeforeReady === true);
    check('ZIP の早落とし: ブラウザーに開かせない', s.dropPrevented === true);
    check('ZIP の早落とし: 本体が動き出してから中身を読む', !s.start && files, JSON.stringify({ start: s.start, msg: s.msg, files }));
    await ctx.close();
  }
  {
    const { ctx, page } = await open('ok', true, 'drop2');
    await page.waitForTimeout(800);
    const s = await state(page);
    check('2 つの早落とし: 1 つだけにするよう知らせる', /1 つだけ/.test(s.msg) && s.start && s.btn === false, s.msg);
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
  {
    // 【0.1821】前に出した履歴の仮の行 (landing.ts): 日が変わっていたら日付を出さない。本体の前に押しても例外にならず、
    // 本体が一覧を読んだら (ここでは履歴が空なので) 押したことを捨てて知らせを消す。開く流れは単体試験 review-1821 (takeEarlyRecent)
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP' });
    await ctx.route(/^https?:/, r => r.abort());
    const page = await ctx.newPage();
    page.on('pageerror', e => check('ページのエラー', false, e.message));
    await page.addInitScript(() => {
      const T = window.__qd = { fake: null };
      try {
        localStorage.setItem('edeliv-viewer-recent-shown', JSON.stringify([
          { dir: true, name: '昨日の工事', sub: 'フォルダ', when: '今日 09:00', gone: false, day: '2000-1-1' },
          { dir: false, name: '今日の工事.zip', sub: 'ZIP', when: '今日 10:00', gone: false, day: (d => d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate())(new Date()) },
        ]));
      } catch { /* file: で使えなければ試験が NG になる */ }
      const mo = new MutationObserver(() => {
        const b = document.querySelector('#qd-recent .qd-recent-open');
        if (!b || !window.QdEarlyFolder || T.fake) return;
        const dts = Array.from(document.querySelectorAll('#qd-recent .qd-recent-dt')).map(x => x.textContent);
        T.fake = { ready: window.QdEarlyFolder.ready, dts, has: document.getElementById('start-screen').classList.contains('qd-has-recent') };
        b.click();
        T.fake.recent = !!window.QdEarlyFolder.recent;
        mo.disconnect();
      });
      mo.observe(document, { childList: true, subtree: true });
    });
    await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
    await page.waitForFunction(() => window.QdEarlyFolder && window.QdEarlyFolder.ready, null, { timeout: 30000 });
    await page.waitForTimeout(800);
    const s = await page.evaluate(() => ({ fake: window.__qd.fake, msg: document.getElementById('loading-status').textContent, recent: window.QdEarlyFolder.recent,
      has: document.getElementById('start-screen').classList.contains('qd-has-recent'), stored: localStorage.getItem('edeliv-viewer-recent-shown') }));
    check('仮の履歴の行: 本体の前に並ぶ', !!s.fake && s.fake.ready === false && s.fake.has, JSON.stringify(s.fake));
    check('仮の履歴の行: 日が変わった行は日付を出さない', !!s.fake && s.fake.dts[0] === '' && s.fake.dts[1] === '今日 10:00', JSON.stringify(s.fake && s.fake.dts));
    check('仮の履歴の行: 押したことを覚える', !!s.fake && s.fake.recent === true);
    check('仮の履歴の行: 本体が一覧を読んだら受け取り、無い行なら知らせを消す', s.recent === null && s.msg === '', JSON.stringify({ recent: s.recent, msg: s.msg }));
    check('仮の履歴の行: 履歴が空なら題字を戻し、空の一覧を覚える', s.has === false && s.stored === '[]', String(s.stored));
    await ctx.close();
  }
} finally {
  await browser.close();
}
console.log(errors.length ? 'エラー ' + errors.length + ' 件' : 'エラーなし');
process.exit(errors.length ? 1 : 0);
