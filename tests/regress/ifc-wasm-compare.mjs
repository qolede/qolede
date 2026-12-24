// 【追加 0.9441】IFC の流し読みと引数の読み (rust/kernels の ifc.rs) を、Chrome の中で 0.8521 までの TypeScript
// (tests/unit/ref/ifc-read-ts.ts に凍結した IfcScanner・parseIfcArgs) と比べる。
//   node tests/regress/ifc-wasm-compare.mjs [符号ごとの乱数の数 (既定 20000)] [--seed=数] [--bench]
//   乱数の文字は tests/unit/ref/ifc-fuzz.ts (単体試験 wasm-kernels-9441 と同じ作り)。UTF-8・UTF-16LE・Shift_JIS・EUC-JP・ISO-2022-JP・
//   windows-1252 のバイトにして、いろいろな片に切って読ませる。残す行・種類ごとの数・形状の番号・頭の文・行の数と、関係の行の引数・
//   選んだときの引数の読みが 1 つも違わないこと。--bench は大きな IFC (約 210 MB) を読む速さ。
//   Edge が無いときは QD_BROWSER に Chrome などの実行ファイルを入れる
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';
import { chromium } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const N = Number(process.argv.find(a => /^\d+$/.test(a)) || 20000);
const bench = process.argv.includes('--bench');
const seed = Number((process.argv.find(a => a.startsWith('--seed=')) || '--seed=9131').slice(7));
const bundle = await rolldown({ input: path.join(root, 'tests/regress/ifc-wasm-compare-entry.ts'), platform: 'browser', logLevel: 'silent' });
const { output } = await bundle.generate({ format: 'iife' });
const kb64 = fs.readFileSync(path.join(root, 'src/vendor/kernels/kernels.wasm.b64.txt'), 'utf8').replace(/\s+/g, '');

const browser = await chromium.launch({ ...(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER } : { channel: 'msedge' }), headless: true, args: ['--enable-features=WebAssemblyUnlimitedSyncCompilation'] });   // 【修正】計算の部品が 8 MB を超え、この指定が無いと画面の側で同期に起こせない
let ng = 0;
try {
  const page = await browser.newPage();
  page.on('pageerror', e => { console.log('NG ページのエラー ' + e.message); ng++; });
  await page.setContent('<!DOCTYPE html><meta charset="utf-8"><title>ifc</title>');
  await page.addScriptTag({ content: output[0].code });
  await page.evaluate(b => window.provide(b), kb64);
  for (const [i, enc] of ['utf-8', 'utf-16le', 'shift_jis', 'euc-jp', 'iso-2022-jp', 'windows-1252'].entries()) {
    const sum = { ok: 0, rels: 0 };
    for (let k = 0; k < N; k += 1000) {
      const r = await page.evaluate(([e, s, n]) => window.cmp(e, s, n), [enc, seed * 1000 + i * 100003 + k, Math.min(1000, N - k)]);
      sum.ok += r.ok; sum.rels += r.rels;
      for (const x of r.ng) if (ng++ < 10) console.log('NG ' + enc + ' ' + x);
    }
    console.log(`${enc}: ${N} 個のうち同じ ${sum.ok}・関係の行の引数 ${sum.rels}`);
  }
  if (bench) {
    const r = await page.evaluate(w => window.bench(w), 100000);
    console.log(`速さ ${r.mb.toFixed(1)} MB: 流し読み 前 ${r.tsScan.toFixed(0)} ms / 部品 ${r.kScan.toFixed(0)} ms、組み立て 前 ${r.tsModel.toFixed(0)} ms / 部品 ${r.kModel.toFixed(0)} ms、` +
      `合わせて ${((r.kScan + r.kModel) / (r.tsScan + r.tsModel)).toFixed(2)} 倍`);
  }
} finally {
  await browser.close();
}
if (ng) { console.log('NG ' + ng + ' 件'); process.exit(1); }
console.log('すべて ok');
