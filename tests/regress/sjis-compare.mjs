// 【追加 0.9741】試験の Shift_JIS の表 (tests/unit/ref/sjis_jis0208.bin) と変換の決まり (ref/sjis-whatwg.ts と同じ) が、
// 【変更 0.10023】部品は encoding_rs (textdec.rs) に換えた。部品とこの決まりが同じかは wasm-kernels-9741.test.ts が確かめる。
// ブラウザの TextDecoder('shift_jis') と同じ字になるかを確かめる。1 バイトの字・2 バイトの全部の組 (表に無い組も)・
// 乱数の並び (壊れた 2 バイトの字・ASCII の 2 バイト目など) を比べる。
//   node tests/regress/sjis-compare.mjs [乱数の数 (既定 20000)]
//   WEB ブラウザは Edge (QD_BROWSER に実行ファイルの場所を書けば、それを使う)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const raw = fs.readFileSync(path.join(here, '../unit/ref/sjis_jis0208.bin'));
const T = new Uint16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
// ref/sjis-whatwg.ts の sjisDecode と同じ決まり
function decode(b) {
  let s = '';
  for (let i = 0; i < b.length;) {
    const c = b[i++];
    if (c <= 0x80) { s += String.fromCharCode(c); continue; }
    if (c >= 0xA1 && c <= 0xDF) { s += String.fromCharCode(0xFF61 - 0xA1 + c); continue; }
    if (!((c >= 0x81 && c <= 0x9F) || (c >= 0xE0 && c <= 0xFC))) { s += '\uFFFD'; continue; }
    if (i >= b.length) { s += '\uFFFD'; break; }
    const t = b[i];
    let cp = 0;
    if ((t >= 0x40 && t <= 0x7E) || (t >= 0x80 && t <= 0xFC)) {
      const p = (c - (c < 0xA0 ? 0x81 : 0xC1)) * 188 + t - (t < 0x7F ? 0x40 : 0x41);
      cp = p >= 8836 && p <= 10715 ? 0xE000 - 8836 + p : T[p];
    }
    if (cp) { s += String.fromCharCode(cp); i++; continue; }
    s += '\uFFFD';
    if (t >= 0x80) i++;
  }
  return s;
}
const N = Number(process.argv[2] || 20000);
let seed = 9211;
const rnd = n => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor((seed / 4294967296) * n); };
const cases = [];
for (let b = 0; b < 256; b++) cases.push([b]);
for (let l = 0x80; l <= 0xFF; l++) for (let t = 0; t <= 0xFF; t++) cases.push([l, t]);
for (let q = 0; q < N; q++) cases.push(Array.from({ length: 1 + rnd(12) }, () => (rnd(3) ? 0x80 + rnd(128) : rnd(256))));
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
let bad = 0;
try {
  const page = await browser.newPage();
  const got = await page.evaluate(cs => { const d = new TextDecoder('shift_jis'); return cs.map(c => d.decode(new Uint8Array(c))); }, cases);
  cases.forEach((c, k) => {
    const w = decode(c);
    if (w !== got[k]) { if (bad++ < 20) console.log('NG', c.map(x => x.toString(16)).join(' '), JSON.stringify(w), JSON.stringify(got[k])); }
  });
} finally { await browser.close(); }
console.log((bad ? 'NG ' : 'すべて ok ') + cases.length.toLocaleString('ja-JP') + ' 通り、違い ' + bad);
process.exit(bad ? 1 : 0);
