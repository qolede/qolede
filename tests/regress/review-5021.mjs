// 【追加 0.5021】速さのレビュー 9 巡目 1 回目 (91 回目) の煙試験: 壊れた XML が多い成果品を開くと、知らせは 1 つにまとまり、
// 管理ファイルの読みが手早く終わることを確かめる (フォルダの <input> で選ぶ道。大きさを先に読む R2 も通る)。見本のファイルは要らない。
//   node tests/regress/review-5021.mjs <Qolede0NNN.html か dist/index.html>
//   ブラウザーは Edge (QD_BROWSER で実行ファイルを替えられる)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-5021-'));
const root = path.join(dir, '業務');
fs.mkdirSync(path.join(root, 'OTHRS', 'ORG001'), { recursive: true });
fs.writeFileSync(path.join(root, 'INDEX_D.XML'), '<?xml version="1.0" encoding="UTF-8"?>\n<gyomudata DTD_version="05"><基礎情報><適用要領基準>土木202602-01</適用要領基準></基礎情報><業務件名>壊れた XML の試験</業務件名></gyomudata>');
for (let i = 1; i <= 600; i++) {
  fs.writeFileSync(path.join(root, 'OTHRS', 'ORG001', `D${i}.xml`), i % 2 ? `<?xml version="1.0"?><data><a>${i}</a>` : `<?xml version="1.0"?><data><a>${i}</a></data>`);
}
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.addInitScript(() => { delete window.showDirectoryPicker; });
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.EDelivViewer, null, { timeout: 60000 });
  await page.waitForTimeout(2000);
  await page.evaluate(() => {
    window.__toasts = 0;
    new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) if (n.parentElement?.id === 'toast-container') window.__toasts++; })
      .observe(document.body, { childList: true, subtree: true });
  });
  const t0 = Date.now();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#folder-btn').click()]);
  await chooser.setFiles(root);
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 120000 });
  const ms = Date.now() - t0;
  const r = await page.evaluate(() => ({ toasts: window.__toasts, text: Array.from(document.querySelectorAll('#toast-container > *')).map(t => t.textContent).join(' / '), tree: document.getElementById('file-tree')?.textContent || '' }));
  check('開けた', /ORG001/.test(r.tree), ms + ' ms');
  check('知らせは 1 つ', r.toasts === 1, String(r.toasts));
  check('知らせに「ほか 297 件」', /XMLファイルの解析に失敗しました: .+ ほか 297 件/.test(r.text), r.text.slice(0, 200));
  check('XML 600 個が 15 秒以内', ms < 15000, ms + ' ms');
} finally {
  await browser.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
if (errors.length) { console.log('NG ' + errors.length + ' 件'); process.exit(1); }
console.log('すべて ok');
