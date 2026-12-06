// 【追加 0.1301】17 回目のコード全体レビューの R1・R2 を Chrome で確かめる (見本は中で作る)。
//   node tests/regress/review-1301.mjs <HTML>
// R2: メンバーが 2 つの .gz と、後ろに 0 の詰め物がある .tgz を開ける (Chrome の DecompressionStream だけでは失敗することも確かめる)
// R1: 壊れた JWW・DWG の知らせが日本語
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = path.resolve(process.argv[2]);
const tar = (name, body) => {
  const h = Buffer.alloc(512);
  h.write(name, 0); h.write('0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116);
  h.write(body.length.toString(8).padStart(11, '0') + '\0', 124); h.write('00000000000\0', 136); h.write('        ', 148); h.write('0', 156); h.write('ustar\0' + '00', 257);
  let sum = 0; for (const b of h) sum += b; h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
  const pad = Buffer.alloc((512 - body.length % 512) % 512);
  return Buffer.concat([h, body, pad, Buffer.alloc(1024)]);
};
const two = Buffer.concat([gzipSync(Buffer.from('ひとつめ-' + 'A'.repeat(100) + '\n')), gzipSync(Buffer.from('ふたつめ-' + 'B'.repeat(100) + '\n'))]);
const tgz = Buffer.concat([gzipSync(tar('INNER.TXT', Buffer.from('tar の中の文字\n'))), Buffer.alloc(4096)]);
const files = [['TWO.TXT.GZ', two.toString('base64')], ['PAD.TGZ', tgz.toString('base64')], ['BAD.JWW', Buffer.from('JwwDatX.' + '\0'.repeat(300)).toString('base64')], ['BAD.DWG', Buffer.from('AC1018' + '\0'.repeat(200)).toString('base64')]];

const browser = await chromium.launch({ executablePath: process.env.QD_BROWSER || undefined });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ja-JP' });
await ctx.route(/^https?:/, r => r.abort());
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push(String(e.message || e)));
await page.addInitScript(fs => {
  const bin = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  window.showDirectoryPicker = async () => ({ kind: 'directory', name: 'R1301', async *values() {
    for (const [n, b] of fs) yield { kind: 'file', name: n, getFile: async () => new File([bin(b)], n, { lastModified: 0 }) };
  } });
}, files);
await page.goto(pathToFileURL(html).href, { waitUntil: 'load' });
let bad = 0;
const ok = (cond, what) => { console.log((cond ? '  ok ' : '  NG ') + what); if (!cond) bad++; };
console.log('R2 前提: Chrome の DecompressionStream は 2 つ目のメンバーで失敗する');
const dsFails = await page.evaluate(async b64 => {
  const u = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  try { await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(); return false; } catch { return true; }
}, files[0][1]);
console.log('  (DecompressionStream だけでは ' + (dsFails ? '失敗する' : '開ける') + ')');
await page.locator('#folder-btn').click();
await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
await page.waitForTimeout(1500);
const textAfter = async (name, ms = 4000) => {
  await page.locator('#sidebar').getByText(name).first().click();
  await page.waitForTimeout(ms);
  return page.evaluate(() => document.body.innerText || '');
};
console.log('R2 メンバーが 2 つの .gz・詰め物のある .tgz');
let t1 = await textAfter('TWO.TXT.GZ');
try {
  await page.getByText('中のファイルをツリーに広げる').first().click({ timeout: 5000 });
  await page.waitForTimeout(2000);
  await page.locator('#sidebar').getByText('TWO.TXT', { exact: true }).first().click({ timeout: 5000 });
  await page.waitForTimeout(3000);
  t1 += await page.evaluate(() => document.body.innerText || '');
} catch (e) { console.log('  (中のファイルを開けなかった: ' + String(e.message || e).split('\n')[0] + ')'); }
ok(!/展開できませんでした/.test(t1), '2 つのメンバーの .gz で「展開できませんでした」が出ない');
ok(/ふたつめ/.test(t1) && /ひとつめ/.test(t1), '2 つのメンバーの中身がどちらも出る');
const t2 = await textAfter('PAD.TGZ');
ok(!/展開できませんでした/.test(t2), '詰め物のある .tgz で「展開できませんでした」が出ない');
ok(/INNER\.TXT/.test(t2), '中のファイル INNER.TXT が出る');
console.log('R1 壊れた図面の知らせ');
const t3 = await textAfter('BAD.JWW', 3000);
ok(/JWW ファイルではありません/.test(t3) && !/Not a JWW/.test(t3), 'JWW の知らせが日本語');
const t4 = await textAfter('BAD.DWG', 3000);
ok(!/Section map page not found|Invalid section type|EOF\b/.test(t4), 'DWG の知らせに英語が無い');
ok(errors.length === 0, 'ページの例外が無い (' + errors.join(' / ') + ')');
await browser.close();
console.log(bad ? 'NG ' + bad + ' 件' : 'すべて合格');
process.exit(bad ? 1 : 0);
