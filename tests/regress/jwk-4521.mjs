// 【追加 0.4521】DOS 版 Jw_cad の図形 (JWK) を Chrome で開いて画面を撮る (見本は手元のフォルダー。リポジトリには入れない)。
//   node tests/regress/jwk-4521.mjs <HTML> <JWK のフォルダー> <出力のフォルダー> [ファイル名の一部 …]
//   フォルダーを選んだことにして、JWK を 1 つずつ押し、描いた所と属性の欄を撮る。描けずに知らせが出たら NG
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const [html, dir, out, ...pick] = process.argv.slice(2).map((a, i) => i < 3 ? path.resolve(a) : a);
fs.mkdirSync(out, { recursive: true });
let names = fs.readdirSync(dir).filter(n => /\.jwk$/i.test(n)).sort();
if (pick.length) names = names.filter(n => pick.some(p => n.includes(p)));
const files = names.map(n => [n, fs.readFileSync(path.join(dir, n)).toString('base64')]);
const browser = await chromium.launch({ executablePath: process.env.QD_BROWSER || undefined });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ja-JP' });
await ctx.route(/^https?:/, r => r.abort());
const page = await ctx.newPage();
await page.addInitScript(fs2 => {
  window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'JWK', async *values() {
    for (const [n, b] of fs2) yield { kind: 'file', name: n, getFile: async () => new File([Uint8Array.from(atob(b), c => c.charCodeAt(0))], n, { lastModified: 0 }) };
  } });
}, files);
await page.goto(pathToFileURL(html).href, { waitUntil: 'load' });
await page.locator('#folder-btn').click();
await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
await page.waitForTimeout(1500);
let bad = 0;
for (const [n] of files) {
  await page.locator('#sidebar').getByText(n, { exact: true }).first().click();
  await page.waitForTimeout(2500);
  const info = await page.evaluate(() => ({
    err: [...document.querySelectorAll('.toast, .error, .qd-error')].map(e => e.textContent.trim()).filter(Boolean).join(' / '),
    attr: (document.getElementById('attr-panel') || document.querySelector('.attr-panel') || document.body).innerText.slice(0, 600)
  }));
  const shot = path.join(out, n.replace(/[\\/:*?"<>|]/g, '_') + '.png');
  await page.screenshot({ path: shot });
  const ng = /読めません|対応していない|エラー|失敗/.test(info.err);
  if (ng) bad++;
  console.log((ng ? 'NG ' : 'ok ') + n + (info.err ? '  [' + info.err.slice(0, 120) + ']' : ''));
}
await browser.close();
console.log(bad ? 'NG ' + bad + ' 件' : 'すべて合格');
process.exit(bad ? 1 : 0);
