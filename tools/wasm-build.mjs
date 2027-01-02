// 【追加 0.594】rust/ の部品を WebAssembly に組み立て、Brotli + base64 にして src/vendor/<名前> に置く (【変更 0.9712】0.9711 までは gzip。brotli と draco は gzip、kernels は縮めない)。
//   npm run wasm          (Rust と wasm32-unknown-unknown が要る。リンカーは要らない)
//   【変更 0.1018】jxl は外の crate (jxl-rs・jxl_cms・moxcms とその依存) を使う。版は rust/Cargo.lock で固定 (--locked)。
//   初めて組み立てるときだけ crates.io から取ってくる (取ったものは ~/.cargo に残る)。kernels なども外の crate を使う
//   npm run wasm -- --check   (作り直して、コミットされた pack と同じバイトか確かめる。書き換えない)
//   npm run wasm -- --only jxl   (【追加 0.1018】名前を挙げた部品だけ書く・確かめる。Rust の版が違うと、ほかの部品のバイトも変わるため)
// できた pack はコミットするので、Rust が無くても npm run release は通る。大きさとハッシュは docs/wasm.txt に残す。
// target は OneDrive の同期を避けて一時フォルダに置く。
// 【追加 0.1018】Rust の版が違うと wasm のバイトも変わる (0.10921 までは rustc 1.97.0 で作った)。
// 【変更 0.10931】版は rust/rust-toolchain.toml で決める (今は 1.100.1。rustup が rust/ の中で自動でその版を使う)。
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { root, srcDir } from './assemble.mjs';
import { encodeGzipPack, encodePack } from './pack-codec.mjs';

// 【変更 0.1018】jxl (JPEG XL の復号) を足した。kernels 以外は src/vendor/<名前> に置き、読む所が ?pack で読む (0.1810 までは ?raw)
const MODULES = [
  // 【削除 0.1491】inflate (TypeScript の common/inflate-raw.ts にした)。【削除 0.1631】sha256 (0.898〜0.1630、packs/qd-sha256-pack.b64)。kernels に入れた
  { name: 'jxl', pack: 'jxl/jxl.wasm.br.b64.txt', simd: true },
  { name: 'sevenz', pack: 'sevenz/sevenz.wasm.br.b64.txt' },   // 【追加 0.1193】7z 書庫 (zesven)。common/sevenz.ts が ?pack で読む (0.1810 までは ?raw)
  { name: 'mpeg1', pack: 'mpeg1/mpeg1.wasm.br.b64.txt' },   // 【追加 0.1713】MPEG-1 の動画 (pl_mpeg、C を clang で組む)。formats/media/mpeg1.ts が ?pack で読む (0.1810 までは ?raw)
  { name: 'md', pack: 'md/md.wasm.br.b64.txt' },   // 【追加 0.10001】Markdown の整形 (comrak 1.5.0 を rust/patches/comrak で手直し)。formats/text/md-render.ts が ?pack で読む
  { name: 'xdw', pack: 'xdw/xdw.wasm.br.b64.txt' },   // 【追加 0.2662】DocuWorks の文書 (ezpzfile-xdw の ezpzxdw-core、MIT)。formats/xdw/xdw-read.ts が ?pack で読む (0.1810 までは ?raw)
  { name: 'mpeg2', pack: 'mpeg2/mpeg2.wasm.br.b64.txt' },   // 【追加 0.3461】MPEG-2 の動画 (libmpeg2・pl_mpeg の音、C を clang で組む)。formats/media/mpeg2.ts が ?pack で読む
  // 【追加 0.4842】RAR 書庫 (libarchive 3.8.12 の RAR・RAR5 の読み取り、BSD-2-Clause)。Rust を使わず、C を wasi-sdk の clang で組む (下の buildC)。
  // common/archive/rar.ts が ?pack で読む
  { name: 'rar', pack: 'rar/rar.wasm.br.b64.txt', c: true },
  // 【追加 0.10771】FFmpeg 9.1 (LGPL-2.1 以降) の一部 (MPEG-TS・MP4 などの分け方、AC-3 などの音の復号、MP4 へのまとめ)。C を wasi-sdk の clang で組む。
  // 組む .c は rust/ffmpeg/c/sources.txt (tools/ffmpeg-vendor.mjs が写したもの)。formats/media/ffmpeg.ts が ?pack で読む
  { name: 'ffmpeg', pack: 'ffmpeg/ffmpeg.wasm.br.b64.txt', c: true },
  // 【追加 0.9711】同梱の部品を Brotli から広げる (brotli-decompressor)。wasm/brotli.ts が ?pack で読む。自分は Brotli にできないので gzip + base64
  { name: 'brotli', pack: 'brotli/brotli.wasm.gz.b64.txt', gzip: true },
  // 【追加 0.10011】LAZ の点の記録の展開 (laz 0.14 = laz-rs、Apache-2.0)。common/laszip.ts が ?pack で読む。0.10010 までは laz-perf (C++、src/vendor/lazperf)
  { name: 'laszip', pack: 'laszip/laszip.wasm.br.b64.txt' },
  // 【追加 0.10012】glTF の Draco 圧縮 (draco-core)。mesh/draco.ts が 3D メッシュの Worker の中で ?raw で読む。Worker の中では Brotli を広げられないので gzip + base64
  { name: 'draco', pack: 'draco/draco.wasm.gz.b64.txt', gzip: true },
  { name: 'ppt', pack: 'ppt/ppt.wasm.br.b64.txt' },   // 【追加 0.10751】PowerPoint 97-2003 (.ppt) の予備の読み取り (自前、[MS-PPT] ほかの公開仕様から)。formats/office/ppt-wasm.ts が ?pack で読む
  // 【追加 0.12071】大きな JPEG 2000 を縮めた解像度で復号する (rusty_jpx)。formats/image/jpx-reduce.ts が ?pack で読む
  { name: 'jpx', pack: 'jpx/jpx.wasm.br.b64.txt' },
  { name: 'tex', pack: 'tex/tex.wasm.br.b64.txt' },   // 【追加 0.12371】DVI を PDF に、LaTeX を HTML と MathML に (自前 + math-core)。formats/tex/tex-wasm.ts が ?pack で読む
  // 【追加 0.1591】計算の芯 (展開・照合値など)。呼ぶ所が同期なので gzip にせず base64 だけにする (new WebAssembly.Module で同期に組み立てる)。
  // 【変更 0.1601】HTML に 1 回だけ埋め込む (src/manifest.json、id="qd-kernels-pack")。0.1600 までは common/kernels.ts が ?raw で読んでいた
  { name: 'kernels', pack: 'kernels/kernels.wasm.b64.txt', raw: true },
];
const check = process.argv.includes('--check');
const onlyAt = process.argv.indexOf('--only'), only = onlyAt >= 0 ? process.argv[onlyAt + 1] : null;
if (only && !MODULES.some(m => m.name === only)) { console.error('--only の名前が違います: ' + only); process.exit(1); }
// 【変更 0.1018】jxl は WASM の SIMD (simd128) を使うので、RUSTFLAGS を変えて別の置き場で組み立てる (kernels のバイトを変えないため)
const targetOf = (m) => path.join(os.tmpdir(), m.simd ? 'qolede-wasm-target-simd' : 'qolede-wasm-target');
for (const simd of [false, true]) {
  const names = MODULES.filter(m => !m.c && !!m.simd === simd && (!only || m.name === only)).map(m => m.name);
  if (!names.length) continue;
  const env = { ...process.env, CARGO_TARGET_DIR: targetOf({ simd }) };
  if (simd) env.RUSTFLAGS = ((process.env.RUSTFLAGS || '') + ' -C target-feature=+simd128').trim();
  // jxl は、使う jxl-rs の crate の名前も jxl なので、版を付けて自分の部品を指す
  const r = spawnSync('cargo', ['build', '--release', '--locked', '--target', 'wasm32-unknown-unknown', ...names.flatMap(n => ['-p', n === 'jxl' ? 'jxl@0.0.0' : n])], { cwd: path.join(root, 'rust'), stdio: 'inherit', shell: false, env });
  if (r.status !== 0) { console.error('cargo build が通りませんでした: ' + (r.error ? r.error.message : '終了コード ' + r.status)); process.exit(1); }
}
// 【追加 0.4842】C だけの部品 (rar) を wasi-sdk の clang で wasm32-wasip1 の reactor に組む。wasi-sdk の置き場は環境変数 QD_WASI_SDK
// (無ければ 1 つ上のフォルダーの wasi-sdk)。docs/wasm.txt の値は wasi-sdk 30 (clang 22) で作ったもの。標準ライブラリは wasi-libc で、
// 使う WASI の関数 (environ_get など 8 つ) は common/archive/rar.ts が中身の無い代わりを渡す
async function buildC(m) {
  const sdk = process.env.QD_WASI_SDK || path.join(root, '..', 'wasi-sdk');
  const clang = path.join(sdk, 'bin', process.platform === 'win32' ? 'clang.exe' : 'clang');
  if (!fs.existsSync(clang)) { console.error(m.name + ': wasi-sdk の clang が見つかりません (' + clang + ')。QD_WASI_SDK で置き場を指定してください'); process.exit(1); }
  const dir = path.join(root, 'rust', m.name, 'c');
  const outDir = path.join(targetOf(m), 'wasm32-unknown-unknown', 'release');
  const objDir = path.join(targetOf(m), 'c-' + m.name);
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(objDir, { recursive: true });
  const common = ['--target=wasm32-wasip1', '--sysroot=' + path.join(sdk, 'share', 'wasi-sysroot'), '-O2', '-ffile-prefix-map=' + root + '=.'];
  // 【追加 0.10771】ffmpeg は FFmpeg の make と同じ引数で組む (-Oz。configure の --enable-small など)。ほかは今までどおり
  const ff = m.name === 'ffmpeg', fd = path.join(dir, 'ffmpeg');
  const cflags = ff
    ? ['-Oz', '-I' + fd, '-D_ISOC11_SOURCE', '-D_FILE_OFFSET_BITS=64', '-D_LARGEFILE_SOURCE', '-D_POSIX_C_SOURCE=200112', '-D_XOPEN_SOURCE=600',
      '-DHAVE_AV_CONFIG_H', '-D_WASI_EMULATED_SIGNAL', '-D_WASI_EMULATED_PROCESS_CLOCKS', '-std=c17', '-fomit-frame-pointer', '-fno-math-errno', '-fno-signed-zeros', '-mstack-alignment=16', '-w']
    : ['-DHAVE_CONFIG_H', '-I' + dir, '-I' + path.join(dir, 'libarchive')];
  const srcs = ff
    ? [path.join(dir, 'glue.c'), ...fs.readFileSync(path.join(dir, 'sources.txt'), 'utf8').split('\n').filter(Boolean).map(f => path.join(fd, ...f.split('/')))]
    : [path.join(dir, 'glue.c'), ...fs.readdirSync(path.join(dir, 'libarchive')).filter(f => f.endsWith('.c')).sort().map(f => path.join(dir, 'libarchive', f))];
  // FFmpeg は 300 本あるので、CPU の数だけ並べて組む。.o の名前は置き場の相対パスから作る (同じ名前の .c が別のフォルダーにある)
  const objs = srcs.map(src => path.join(objDir, path.relative(dir, src).split(path.sep).join('_').replace(/\.c$/, '.o')));
  let next = 0, bad = null;
  const run = (args) => new Promise(res => { const p = spawn(clang, args, { stdio: 'inherit' }); p.on('close', res); p.on('error', () => res(1)); });
  await Promise.all(Array.from({ length: Math.max(1, Math.min(os.cpus().length, 16)) }, async () => {
    while (next < srcs.length && !bad) {
      const i = next++;
      const args = [...common.filter(a => !ff || a !== '-O2'), ...cflags, '-c', srcs[i], '-o', objs[i]];
      if (await run(args) !== 0) bad = srcs[i];
    }
  }));
  if (bad) { console.error(m.name + ': ' + path.relative(root, bad) + ' を組めませんでした'); process.exit(1); }
  const libs = ff ? ['-lm', '-lwasi-emulated-signal', '-lwasi-emulated-process-clocks'] : [];
  const r = spawnSync(clang, [...common, '-mexec-model=reactor', '-Wl,--gc-sections', '-Wl,--strip-all', '-Wl,-z,stack-size=1048576', '-o', path.join(outDir, m.name + '.wasm'), ...objs, ...libs], { stdio: 'inherit' });
  if (r.status !== 0) { console.error(m.name + ': リンクできませんでした'); process.exit(1); }
}
for (const m of MODULES) if (m.c && (!only || m.name === only)) await buildC(m);
const lines = ['# rust/ から作った wasm の記録 (tools/wasm-build.mjs が書く)。名前 / wasm のバイト数 / pack のバイト数 / wasm の SHA-256'];
let same = true;
const recorded = new Map(fs.existsSync(path.join(root, 'docs', 'wasm.txt')) ? fs.readFileSync(path.join(root, 'docs', 'wasm.txt'), 'utf8').split('\n').filter(l => l && !l.startsWith('#')).map(l => [l.split(' ')[0], l]) : []);
for (const m of MODULES) {
  if (only && m.name !== only) { if (recorded.has(m.name)) lines.push(recorded.get(m.name)); continue; }   // 挙げなかった部品は記録をそのまま残す
  const wasm = fs.readFileSync(path.join(targetOf(m), 'wasm32-unknown-unknown', 'release', m.name + '.wasm'));
  const b64 = m.raw ? wasm.toString('base64') + '\n' : m.gzip ? encodeGzipPack(wasm) : encodePack(wasm);   // 【変更 0.9712】gzip → Brotli
  const out = path.join(srcDir, 'vendor', ...m.pack.split('/'));
  const sha = crypto.createHash('sha256').update(wasm).digest('hex');
  if (check) {
    const eq = fs.existsSync(out) && fs.readFileSync(out, 'utf8') === b64;
    console.log(m.name + ': ' + (eq ? '同じ' : '違う'));
    same &&= eq;
  } else fs.writeFileSync(out, b64);
  lines.push(`${m.name} ${wasm.length} ${b64.length} ${sha}`);
  console.log(`${m.name}: wasm ${wasm.length.toLocaleString()} バイト → pack ${b64.length.toLocaleString()} バイト  ${sha}`);
}
if (!check) fs.writeFileSync(path.join(root, 'docs', 'wasm.txt'), lines.join('\n') + '\n');
process.exit(same ? 0 : 1);
