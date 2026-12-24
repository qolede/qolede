// 【追加 0.9401】ZIP の Deflate の展開を、部品 (rust/kernels の zip_inflate) と 0.9400 までの道 (Chrome の DecompressionStream) で比べる。
//   node tests/regress/zip-wasm-compare.mjs [壊したデータの数 (既定 20000)] [--seed=数] [--bench]
//   見本: いろいろな中身 (文字・XML・乱数・繰り返し・空) を zlib の水準 0〜9・戦略 (固定の符号・ハフマンだけ・RLE) で圧縮したものと、
//   それを壊したもの (ビットを反転・切る・余分なバイトを足す・バイトを入れる) を、読み方 (全体・先頭だけ・上限つき) と書庫に書かれた
//   大きさ (正しい・0・少ない・多い) を変えて展開し、出力 (長さとハッシュ) か誤り (種類と文) が 1 つも違わないこと。
//   ただし壊れたデータを先頭だけ・上限つきで読んだときは、前は内蔵の展開の区切り (64 KB ずつ) しだいで読めたり上限の知らせになったりしたが、
//   今は必ず「壊れている」にする (決めた違い。数だけ出す)。
//   Edge が無いときは QD_BROWSER に Chrome などの実行ファイルを入れる
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';
import { chromium } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const N = Number(process.argv.find(a => /^\d+$/.test(a)) || 20000);
const bench = process.argv.includes('--bench');
let seed = Number((process.argv.find(a => a.startsWith('--seed=')) || '--seed=9251').slice(7));
const rnd = (n) => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) % n; };   // mulberry32
const bundle = await rolldown({ input: path.join(root, 'tests/regress/zip-wasm-compare-entry.ts'), platform: 'browser', logLevel: 'silent' });
const code = (await bundle.generate({ format: 'iife' })).output[0].code;
const kb64 = fs.readFileSync(path.join(root, 'src/vendor/kernels/kernels.wasm.b64.txt'), 'utf8').replace(/\s+/g, '');

const rbytes = (n) => { const b = Buffer.alloc(n); for (let i = 0; i < n; i++) b[i] = rnd(256); return b; };
const contents = [
  Buffer.alloc(0), Buffer.from('a'), Buffer.from('ABCDE'), Buffer.from('本文の試験です。'.repeat(50)),
  Buffer.from(Array.from({ length: 3000 }, (_, i) => `<row r="${i}"><v>${i * 7 % 97}</v></row>`).join('')),
  rbytes(5000), rbytes(70000), Buffer.alloc(100000, 0x41), Buffer.concat([rbytes(20000), Buffer.alloc(40000, 7), rbytes(300)]),
  Buffer.from(Array.from({ length: 70000 }, (_, i) => (i * i) & 0xff))
];
const seeds = [];
for (const c of contents) {
  for (const level of [0, 1, 6, 9]) seeds.push([zlib.deflateRawSync(c, { level }), c]);
  for (const strategy of [zlib.constants.Z_FIXED, zlib.constants.Z_HUFFMAN_ONLY, zlib.constants.Z_RLE]) seeds.push([zlib.deflateRawSync(c, { strategy }), c]);
}
const crcOf = (b) => zlib.crc32(b) >>> 0;
const mutate = (b) => {
  b = Buffer.from(b);
  const op = rnd(6);
  if (op === 0 && b.length) { const k = 1 + rnd(3); for (let i = 0; i < k; i++) b[rnd(b.length)] ^= 1 << rnd(8); return b; }
  if (op === 1) return b.subarray(0, rnd(b.length + 1));
  if (op === 2) return Buffer.concat([b, rbytes(1 + rnd(8))]);
  if (op === 3 && b.length) { const p = rnd(b.length); return Buffer.concat([b.subarray(0, p), rbytes(1 + rnd(4)), b.subarray(p)]); }
  if (op === 4 && b.length) { b[rnd(Math.min(b.length, 8))] = rnd(256); return b; }
  return rbytes(1 + rnd(64));
};

const browser = await chromium.launch({ ...(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER } : { channel: 'msedge' }), headless: true, args: ['--enable-features=WebAssemblyUnlimitedSyncCompilation'] });   // 【修正】計算の部品が 8 MB を超え、この指定が無いと画面の側で同期に起こせない
let ng = 0, total = 0, allowedCases = 0, allowedReads = 0;
try {
  const page = await browser.newPage();
  page.on('pageerror', e => { console.log('NG ページのエラー ' + e.message); ng++; });
  await page.setContent('<!DOCTYPE html><meta charset="utf-8"><title>zip</title>');
  await page.addScriptTag({ content: code });
  await page.evaluate(b => window.provide(b), kb64);
  const cases = [];
  for (const [c, orig] of seeds) {
    for (const u of [orig.length, 0, Math.max(0, orig.length - 1), orig.length + 1]) cases.push([c, u, crcOf(orig)]);
    cases.push([c, orig.length, null]);
    cases.push([c, orig.length, (crcOf(orig) ^ 1) >>> 0]);
  }
  for (let i = 0; i < N; i++) {
    const [c, orig] = seeds[rnd(seeds.length)];
    const u = [orig.length, 0, orig.length + rnd(5) - 2][rnd(3)];
    cases.push([mutate(c), Math.max(0, u), rnd(2) ? crcOf(orig) : null]);
  }
  for (let i = 0; i < cases.length; i += 200) {
    const part = cases.slice(i, i + 200);
    const res = await page.evaluate(async list => { const out = []; for (const [b, u, c] of list) out.push(await window.cmp(b, u, c)); return out; }, part.map(([b, u, c]) => [b.toString('base64'), u, c]));
    res.forEach((bad, j) => {
      total++;
      if (bad.length && bad[0].startsWith('allowed:')) { allowedCases++; allowedReads += Number(bad.shift().slice(8)); }
      if (bad.length && ng++ < 10) console.log('NG ' + part[j][0].toString('hex').slice(0, 80) + '\n' + bad.join('\n'));
    });
  }
  console.log(`展開 ${total} 個 × 読み方 6 通り: 違い ${ng} (決めた違い: 壊れたデータを先頭だけ・上限つきで読んだ ${allowedCases} 個 ${allowedReads} 回は、前は区切りしだいで読めたが今は「壊れている」)`);
  if (bench) {
    const xml = Buffer.from(Array.from({ length: 300000 }, (_, i) => `<row r="${i}"><c t="s"><v>${i * 7 % 1000}</v></c><c><v>${(i * 3.14159).toFixed(3)}</v></c></row>\n`).join(''));
    const rb = rbytes(8e6);
    for (const [label, d] of [['XML 20 MB', xml], ['XML 1 MB', xml.subarray(0, 1e6)], ['XML 50 KB', xml.subarray(0, 5e4)], ['圧縮できない 8 MB', rb], ['半々 16 MB', Buffer.concat([rb, xml.subarray(0, 8e6)])]]) {
      const c = zlib.deflateRawSync(d);
      const r = await page.evaluate(([s, u, n]) => window.bench(s, u, n), [c.toString('base64'), d.length, d.length > 5e6 ? 5 : 40]);
      console.log(`速さ ${label}: 内蔵 ${r.stream.toFixed(2)} ms / 部品 ${r.kernels.toFixed(2)} ms (${(r.kernels / r.stream).toFixed(2)} 倍)`);
    }
  }
} finally {
  await browser.close();
}
if (ng) { console.log('NG ' + ng + ' 件'); process.exit(1); }
console.log('すべて ok');
