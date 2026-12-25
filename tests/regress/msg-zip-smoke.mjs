// 【追加 0.15151】Outlook の .msg の表示と、【追加 0.15152】BZip2・LZMA・Zstandard・XZ・PPMd の ZIP を広げて開けることの煙試験
//   node tests/regress/msg-zip-smoke.mjs <Qolede0NNN.html> [画面を撮るフォルダ]   (QD_BROWSER = ブラウザーの実行ファイル)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { PROPS, attach, bin, buildCfb, props, recip, uni } from '../fixtures/msg-make.mjs';

const html = process.argv[2], shots = process.argv[3];
const zips = fs.readFileSync(new URL('../unit/ref/zip-methods-data.ts', import.meta.url), 'utf8');
const data = {
  '打合せ.msg': buildCfb({
    [PROPS]: props(32, [[0x0039, 0x0040, (BigInt(Date.parse('2026-12-25T01:02:03Z')) + 11644473600000n) * 10000n]]),
    ...uni('0037', '打合せ記録の送付'), ...uni('0C1A', '佐藤 太郎'), ...uni('5D01', 'taro@example.jp'),
    ...uni('1000', '本文の 1 行目\r\n2 行目\r\n'),
    [recip(0)]: { [PROPS]: props(8, [[0x0c15, 3, 1]]), ...uni('3001', '鈴木 花子'), ...uni('39FE', 'hanako@example.jp') },
    [attach(0)]: { [PROPS]: props(8, [[0x3705, 3, 1]]), ...uni('3707', '一覧.csv'), ...bin('3701', Buffer.from('番号,名称\r\n1,図面\r\n')) },
  }).toString('base64'),
};
for (const m of ['bzip2', 'lzma', 'zstd', 'xz', 'ppmd']) data[m + '.zip'] = new RegExp('export const ' + m + " = '([^']+)'").exec(zips)[1];
const names = Object.keys(data);
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.exposeFunction('__qdRead', n => data[n]);
  await page.addInitScript(ns => {
    window.showDirectoryPicker = async () => ({ kind: 'directory', name: '工事', async *values() {
      for (const n of ns) yield { kind: 'file', name: n, getFile: async () => {
        const b = atob(await window.__qdRead(n)), u = new Uint8Array(b.length);
        for (let k = 0; k < b.length; k++) u[k] = b.charCodeAt(k);
        return new File([u], n, { lastModified: 0 });
      } };
    } });
  }, names);
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  await page.evaluate(() => window.EDelivViewer.jumpToFileName('打合せ.msg'));
  await page.waitForSelector('.mail-head', { timeout: 10000 });
  const mail = await page.evaluate(() => document.querySelector('.mail-head').closest('.md-body').textContent);
  check('.msg の件名・宛先・本文・添付', ['打合せ記録の送付', 'hanako@example.jp', '本文の 1 行目', '一覧.csv'].every(s => mail.includes(s)), mail.slice(0, 300));
  if (shots) await page.screenshot({ path: path.join(shots, 'msg.png') });
  for (const n of names.filter(x => x.endsWith('.zip'))) {
    await page.evaluate(x => window.EDelivViewer.jumpToFileName(x), n);
    await page.waitForSelector('#view-unsupported .qd-zip-in', { timeout: 10000 });
    await page.click('.qd-zip-in-bar button');
    const inner = n.replace('.zip', '.txt'), id = 'root/' + n + '/' + inner;
    await page.waitForFunction(i => window.EDelivViewer.state.files.some(f => f.id === i), id, { timeout: 15000 }).catch(() => {});
    const ok = await page.evaluate(async i => {
      const f = window.EDelivViewer.state.files.find(x => x.id === i);
      return !!f;
    }, id);
    check(n + ' の中身がツリーに並ぶ', ok);
    await page.evaluate(x => window.EDelivViewer.jumpToFileName(x), inner);
    await page.waitForTimeout(300);
    if (shots) await page.screenshot({ path: path.join(shots, n + '.png') });
    const text = await page.evaluate(() => document.getElementById('view-text').textContent);
    check(n + ' の中の文字を開ける', /打合せ記録/.test(text) && /成果品/.test(text), text.slice(0, 60));
  }
} finally { await browser.close(); }
process.exit(errors.length ? 1 : 0);
