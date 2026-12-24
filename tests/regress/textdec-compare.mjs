// 【追加 0.10041】部品の文字コード (rust/kernels の textdec.rs = encoding_rs) が、ブラウザの TextDecoder と同じ字になるかを確かめる。
// 0.10031 までは部品がブラウザの TextDecoder を呼んでいたので、ここが同じなら前と同じ読み。1 バイトの全部・2 バイトの全部の組・乱数の並びを、
// 日本語の文字コードと、メールなどで出てくるほかの文字コードで比べる。
//   node tests/regress/textdec-compare.mjs [乱数の数 (文字コードごと、既定 5000)]
//   WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';
import { chromium } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const N = Number(process.argv[2] || 5000);
const bundle = await rolldown({ input: path.join(root, 'tests/regress/textdec-compare-entry.ts'), platform: 'browser', logLevel: 'silent' });
const code = (await bundle.generate({ format: 'iife' })).output[0].code;
const kb64 = fs.readFileSync(path.join(root, 'src/vendor/kernels/kernels.wasm.b64.txt'), 'utf8').replace(/\s+/g, '');
const labels = ['shift_jis', 'euc-jp', 'iso-2022-jp', 'utf-8', 'utf-16le', 'utf-16be', 'windows-1252', 'iso-8859-1', 'gbk', 'gb18030', 'big5', 'euc-kr',
  'windows-1251', 'koi8-r', 'iso-8859-2', 'iso-8859-15', 'windows-874', 'ibm866', 'macintosh', 'windows-1250'];
let seed = 10041;
const rnd = n => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor((seed / 4294967296) * n); };
const cases = [];
for (const l of labels) {
  for (let b = 0; b < 256; b++) cases.push([l, [b]]);
  if (['shift_jis', 'euc-jp', 'big5', 'euc-kr', 'gbk'].includes(l)) for (let a = 0x80; a <= 0xFF; a++) for (let b = 0; b <= 0xFF; b++) cases.push([l, [a, b]]);
  for (let q = 0; q < N; q++) cases.push([l, Array.from({ length: 1 + rnd(12) }, () => (rnd(4) ? 0x80 + rnd(128) : rnd(5) ? rnd(128) : 0x1B))]);
  if (l === 'iso-2022-jp') for (let q = 0; q < N; q++) {
    const a = [];
    for (let k = 0; k < 1 + rnd(6); k++) {
      const r = rnd(6);
      if (r === 0) a.push(0x1B, 0x24, 0x42); else if (r === 1) a.push(0x1B, 0x28, 0x42); else if (r === 2) a.push(0x1B, 0x28, 0x49); else if (r === 3) a.push(0x1B, 0x28, 0x4A);
      else a.push(0x21 + rnd(94), 0x21 + rnd(94));
      if (rnd(6) === 0) a.push(rnd(256));
    }
    cases.push([l, a]);
  }
}
const browser = await chromium.launch({ ...(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER } : { channel: 'msedge' }), headless: true, args: ['--enable-features=WebAssemblyUnlimitedSyncCompilation'] });   // 【修正】計算の部品が 8 MB を超え、この指定が無いと画面の側で同期に起こせない
let bad = 0, known = 0;
try {
  const page = await browser.newPage();
  await page.addScriptTag({ content: code });
  await page.evaluate(b => window.provide(b), kb64);
  for (let i = 0; i < cases.length; i += 20000) {
    const r = await page.evaluate(c => window.cmp(c), cases.slice(i, i + 20000));
    for (const s of r.bad) if (bad < 20) console.log('NG', s);
    bad += r.n; known += r.known;
  }
  console.log(browser.version());
} finally { await browser.close(); }
console.log((bad ? 'NG ' : 'すべて ok ') + cases.length.toLocaleString('ja-JP') + ' 通り、違い ' + bad + ' (ほかに Chrome が仕様と違う所 ' + known + ')');
process.exit(bad ? 1 : 0);
