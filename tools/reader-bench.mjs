// 【追加 0.594】読み取りの時間とピークメモリを、1 ファイルごとに別のプロセスで測る。Rust へ置き換える前後を同じ物差しで比べるため。
//   node tools/reader-bench.mjs [--runs 3] [--out 結果.json] <ファイル> ...
// src/cad-engine と点群の読み取りを Node 用に 1 つに束ね、ファイルごとに子プロセスで読む。子は読み終えたら、読むのにかかった時間と
// プロセスの最大メモリ (maxRSS)・読む前のメモリを返す。Worker の中で初めて開いたときに近い。画面の描きは含まない。
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { root } from './assemble.mjs';

// 点群の拡張子 (PointRead で読む)。ほかは図面の読み取りで読む
const POINT = new Set(['las', 'laz', 'ply', 'pcd', 'e57', 'ptx', 'pts', 'xyz']);

// src/cad-engine と点群の読み取りを Node 用の 1 つの ES モジュールに束ね、その置き場を返す
async function bundle() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-bench-'));
  const entry = path.join(dir, 'entry.ts');
  fs.writeFileSync(entry, `export * from ${JSON.stringify(path.join(root, 'src/cad-engine/index.ts').replaceAll('\\', '/'))};
export { PointRead } from ${JSON.stringify(path.join(root, 'src/app/formats/points/point-read.ts').replaceAll('\\', '/'))};\n`);
  await build({ configFile: false, root: dir, logLevel: 'error', build: { outDir: path.join(dir, 'out'), minify: false, target: 'esnext', ssr: entry, rollupOptions: { output: { entryFileNames: 'bench.mjs' } } } });
  return path.join(dir, 'out', 'bench.mjs');
}

// 子プロセス: 1 ファイルを読み、時間・図形 (点) の数・読む前のメモリ・最大のメモリを @@ に続く 1 行の JSON で出す
async function child(mod, file) {
  globalThis.window = globalThis;
  const E = await import(pathToFileURL(mod).href);
  const u = fs.readFileSync(file);
  const buf = u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength);
  const ext = path.extname(file).slice(1).toLowerCase(), name = path.basename(file);
  const before = process.memoryUsage().rss;
  const t0 = performance.now();
  let count;
  if (POINT.has(ext)) {
    const ps = await E.PointRead.read(new File([u], name));
    count = ps.n + ' 点';
  } else {
    const R = { dxf: E.DxfReader, dwg: E.DwgReader, p21: E.P21Reader, sfc: E.SfcReader, sfz: E.SxfZipReader, p2z: E.SxfZipReader, jww: E.JwwReader, dwf: E.DwfReader, dwfx: E.DwfReader, w2d: E.DwfReader, dgn: E.DgnReader }[ext];
    const doc = await R.parse(buf, name);
    count = doc.entities().length + ' 図形';
  }
  const ms = performance.now() - t0;
  process.stdout.write('@@' + JSON.stringify({ ms, count, beforeMB: before / 1048576, peakMB: process.resourceUsage().maxRSS / 1024 }) + '\n');
}

if (process.argv[2] === '--child') {
  await child(process.argv[3], process.argv[4]);
} else {
  // 親: ファイルごとに runs 回子プロセスを起こし、真ん中の値・最小・最大と最大のメモリを出す
  const args = process.argv.slice(2);
  const take = (k, d) => { const i = args.indexOf(k); if (i < 0) return d; const v = args[i + 1]; args.splice(i, 2); return v; };
  const runs = Number(take('--runs', 3)), outFile = take('--out', null);
  const mod = await bundle();
  const rows = [];
  for (const file of args) {
    const rs = [];
    let error = null;
    for (let i = 0; i < runs && !error; i++) {
      const r = spawnSync(process.execPath, ['--max-old-space-size=8192', import.meta.filename, '--child', mod, file], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 26 });
      const m = /^@@(.*)$/m.exec(r.stdout || '');
      if (m) rs.push(JSON.parse(m[1])); else error = (r.stderr || r.error?.message || '失敗').trim().split('\n').slice(0, 3).join(' ').slice(0, 300);
    }
    const ms = rs.map(r => r.ms).sort((a, b) => a - b);
    const row = { file: path.basename(file), MB: fs.statSync(file).size / 1048576, ms: ms[ms.length >> 1], minMs: ms[0], maxMs: ms[ms.length - 1], beforeMB: rs[0]?.beforeMB, peakMB: rs.length ? Math.max(...rs.map(r => r.peakMB)) : undefined, count: rs[0]?.count, error };
    rows.push(row);
    console.log(error ? `${row.file}: 失敗 ${error}` : `${row.file}: ${row.MB.toFixed(1)} MB  ${row.ms.toFixed(0)} ms (${row.minMs.toFixed(0)}〜${row.maxMs.toFixed(0)})  ピーク ${row.peakMB.toFixed(0)} MB  ${row.count}`);
  }
  if (outFile) fs.writeFileSync(outFile, JSON.stringify(rows, null, 1));
}
