// 【追加 0.598】DXF の読み取りを直すときに、前の版と図面が同じかを手元の見本の全件で比べる。repo の外の見本を使うので単体試験には入れない。
//   node tools/dxf-compare.mjs <基準の repo のフォルダ> <見本のフォルダ> ...
// 基準と今の src/cad-engine をそれぞれ Node 用に束ね、図面全体と読み飛ばしの記録を JSON にして比べる。違うファイルの名前と、最初に違う所を出す。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { root } from './assemble.mjs';

const [base, ...dirs] = process.argv.slice(2);
if (!base || !dirs.length) { console.error('使い方: node tools/dxf-compare.mjs <基準の repo> <見本のフォルダ> ...'); process.exit(2); }

// repo の src/cad-engine を Node 用に束ねて読み込む (基準と今を別の一時フォルダに)
async function bundle(repo, name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-dxf-' + name + '-'));
  const entry = path.join(dir, 'entry.ts');
  fs.writeFileSync(entry, `export * from ${JSON.stringify(path.resolve(repo, 'src/cad-engine/index.ts').replaceAll('\\', '/'))};\n`);
  await build({ configFile: false, root: dir, logLevel: 'error', build: { outDir: path.join(dir, 'out'), minify: false, target: 'esnext', ssr: entry, rollupOptions: { output: { entryFileNames: 'cad.mjs' } } } });
  return import(pathToFileURL(path.join(dir, 'out', 'cad.mjs')).href);
}
const A = await bundle(base, 'base'), B = await bundle(root, 'new');
const files = [];
const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.dxf$/i.test(e.name)) files.push(p); } };   // フォルダーの中の .dxf を下まで集める
dirs.forEach(walk);
// 図面全体と読み飛ばしの記録を JSON の文字にする (数でない値は文字にして比べられるように)。例外は ERR と理由
const snap = async (M, buf, name) => {
  M.ParseWarn.reset();
  try {
    const doc = await M.DxfReader.parse(buf.slice(0), name);
    return JSON.stringify({ doc, warn: M.ParseWarn.snapshot() }, (_k, v) => (typeof v === 'number' && !Number.isFinite(v) ? String(v) : v));
  } catch (e) { return 'ERR ' + e.message; }
};
let same = 0, binary = 0, errors = 0;
const diff = [];
for (const f of files) {
  const u = fs.readFileSync(f), buf = u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength);
  if (u.subarray(0, 18).toString('latin1') === 'AutoCAD Binary DXF') binary++;
  const x = await snap(A, buf, path.basename(f)), y = await snap(B, buf, path.basename(f));
  if (x.startsWith('ERR')) errors++;
  if (x === y) { same++; continue; }
  // 最初に違う位置を探し、その前後を出す
  let i = 0;
  while (i < x.length && x[i] === y[i]) i++;
  diff.push(f);
  console.log(`違う: ${f}\n  長さ ${x.length} と ${y.length}\n  基準: ${x.slice(Math.max(0, i - 60), i + 80)}\n  今  : ${y.slice(Math.max(0, i - 60), i + 80)}`);
}
console.log(`${files.length} 件 (バイナリ ${binary} 件): 同じ ${same} 件、違う ${diff.length} 件、基準で例外 ${errors} 件`);
process.exit(diff.length ? 1 : 0);
