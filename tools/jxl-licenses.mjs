// 【追加 0.1018】rust/jxl (JPEG XL の復号) が使う crate の使用許諾を集めて rust/jxl/LICENSES.txt に書く。
//   node tools/jxl-licenses.mjs      (Rust が要る。crate の写しは cargo が ~/.cargo に取ってきたものを読む)
// crate の版を変えたら (rust/Cargo.lock)、npm run wasm -- --only jxl の後にこれを走らせ、node tools/jxl-jxr-pack.mjs で注釈に写す。
// 二つ以上から選べる許諾は、GPL-3.0 と両立する MIT (無ければ BSD-3-Clause) を選ぶ。同じ文のものはまとめる。
// alloc-stdlib は包みに許諾の文が無いので、同じ作者・同じ許諾の alloc-no-stdlib の文を使う。
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { root } from './assemble.mjs';

// 【追加 0.1193】部品の名前を渡せる (node tools/jxl-licenses.mjs sevenz で rust/sevenz/LICENSES.txt)。既定は jxl
const NAME = process.argv[2] || 'jxl';
const WHAT = { jxl: 'JPEG XL の復号', sevenz: '7z 書庫の展開', xdw: 'DocuWorks の文書の読み取り', brotli: '同梱の部品を Brotli から広げる所', kernels: '計算の芯', md: 'Markdown の整形', tex: 'TeX・DVI の表示', laszip: 'LAZ の点の記録の展開', draco: 'glTF の Draco 圧縮の復号', ppt: 'PowerPoint 97-2003 (.ppt) の予備の読み取り', jpx: '大きな JPEG 2000 を縮めた解像度で復号する所' }[NAME];   // 【変更 0.2662】xdw 【変更 0.9711】brotli 【変更 0.9931】kernels 【変更 0.10001】md 【変更 0.10011】laszip 【変更 0.10012】draco 【変更 0.10751】ppt
if (!WHAT) { console.error('部品の名前が違います: ' + NAME); process.exit(1); }

// rust/ で cargo を走らせて出力を返す (失敗したら止まる)
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { cwd: path.join(root, 'rust'), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, shell: false });
  if (r.status !== 0) { console.error(cmd + ' が通りませんでした: ' + (r.stderr || r.error)); process.exit(1); }
  return r.stdout;
};
const meta = JSON.parse(run('cargo', ['metadata', '--format-version', '1', '--locked', '--filter-platform', 'wasm32-unknown-unknown']));
const byId = new Map(meta.packages.map(p => [p.id, p]));
const nodes = new Map(meta.resolve.nodes.map(n => [n.id, n]));
// 指定の部品 (NAME。既定は jxl) から通常の依存 (build・dev を除く) でたどれる crate
const jxl = meta.packages.find(p => p.name === NAME && p.source == null);
const seen = new Set(), stack = [jxl.id];
while (stack.length) {
  const id = stack.pop();
  for (const d of nodes.get(id).deps) {
    if (!d.dep_kinds.some(k => k.kind == null)) continue;
    // 【追加 0.9931】kernels では、組み立てのときだけ動く proc-macro (thiserror-impl など) とその先は wasm に入らないので数えない
    // 【変更 0.10931】どの部品でも数えない。workspace の中で draco が bytemuck の derive を使うので、jxl・sevenz・xdw の bytemuck にも bytemuck_derive (と syn など) が
    // 依存として付いて見え、作り直すと wasm に入らない crate の許諾が載ってしまった
    // 【追加 0.12101】uuid (cfb が使う) の wasm-bindgen は js の機能を入れたときだけの依存で、wasm には入らない (cargo tree に出ない) のに
    // cargo metadata には出るので数えない
    if (byId.get(id).name === 'uuid' && byId.get(d.pkg).name === 'wasm-bindgen') continue;
    if (byId.get(d.pkg).targets.some(t => t.kind.includes('proc-macro'))) continue;   // 【変更 0.10012】draco (bytemuck_derive) も
    if (!seen.has(d.pkg)) { seen.add(d.pkg); stack.push(d.pkg); }
  }
}
const pkgs = [...seen].map(id => byId.get(id)).sort((a, b) => a.name.localeCompare(b.name));
const FILES = ['LICENSE-MIT', 'LICENSE-MIT.txt', 'LICENSE-MIT.md', 'LICENSE-MIT-0.md', 'LICENSE_MIT', 'LICENSE', 'LICENSE.md', 'LICENSE.txt', 'COPYING'];   // 【変更 0.1193】ppmd-rust は MIT-0 【変更 0.10001】comrak は COPYING
const groups = new Map();
for (const p of pkgs) {
  let dir = path.dirname(p.manifest_path);
  if (p.name === 'alloc-stdlib' && pkgs.some(q => q.name === 'alloc-no-stdlib')) dir = path.dirname(pkgs.find(q => q.name === 'alloc-no-stdlib').manifest_path);
  // 【追加 0.10012】crate の包みに許諾の文が入っていないもの (draco-core) は、リポジトリの LICENSE を rust/<部品>/licenses/<crate>-LICENSE に写して置く
  const f = FILES.map(n => path.join(dir, n)).find(x => fs.existsSync(x)) ?? [path.join(root, 'rust', NAME, 'licenses', p.name + '-LICENSE')].find(x => fs.existsSync(x));
  if (!f) { console.error(p.name + ' の許諾の文が見つかりません'); process.exit(1); }
  const text = fs.readFileSync(f, 'utf8').replaceAll('\r\n', '\n').trim() + '\n';
  const lic = p.license || '';
  const multi = / OR |\//.test(lic);
  const chosen = /MIT-0/.test(path.basename(f)) ? 'MIT-0' : /^LICENSE[-_]MIT/.test(path.basename(f)) || !/BSD/.test(lic) ? 'MIT' : 'BSD-3-Clause';
  const authors = (p.authors || []).map(a => a.replace(/\s*<[^>]*>/, '')).join(', ');
  // 【追加 0.5001】rust/patches に写して直した crate (rust/Cargo.toml の [patch.crates-io]) は、直したことを書く (Apache-2.0 の 4 条 b)
  const patched = p.source == null && /[\\/]patches[\\/]/.test(p.manifest_path) ? '。rust/patches/' + p.name + ' で直したもの (README_qolede.txt)' : '';
  const label = `${p.name} ${p.version} (${lic}${authors ? '。作者: ' + authors : ''}${multi ? '。' + chosen + ' を選ぶ' : ''}${patched})`;
  if (!groups.has(text)) groups.set(text, []);
  groups.get(text).push(label);
  // 【追加 0.10011】laz (laz-rs) は LICENSE.txt に著作権の表示と Apache-2.0 の短い文、COPYING に Apache-2.0 の全文がある。両方を載せる
  const copying = path.join(dir, 'COPYING');
  if (/Apache-2\.0/.test(lic) && !multi && fs.existsSync(copying)) {
    const t = fs.readFileSync(copying, 'utf8').replaceAll('\r\n', '\n').trim() + '\n';
    if (!groups.has(t)) groups.set(t, []);
    groups.get(t).push(p.name + ' ' + p.version + ' の Apache License 2.0 の全文 (COPYING)');
  }
  // 【追加 0.2662】encoding_rs は文字コードの表が WHATWG の Encoding Standard (BSD-3-Clause) から来ていて、その文も要る
  const wg = path.join(dir, 'LICENSE-WHATWG');
  if (fs.existsSync(wg)) {
    const t = fs.readFileSync(wg, 'utf8').replaceAll('\r\n', '\n').trim() + '\n';
    if (!groups.has(t)) groups.set(t, []);
    groups.get(t).push(p.name + ' ' + p.version + ' の中の WHATWG Encoding Standard の表 (BSD-3-Clause)');
  }
  // 【追加 0.10001】Unicode の表を持つ crate (finl_unicode・unicode-normalization) は、その表の許諾 (Unicode License) の文も要る
  const uni = path.join(dir, 'LICENSE-UNICODE');
  if (fs.existsSync(uni)) {
    const t = fs.readFileSync(uni, 'utf8').replaceAll('\r\n', '\n').trim() + '\n';
    if (!groups.has(t)) groups.set(t, []);
    groups.get(t).push(p.name + ' ' + p.version + ' の中の Unicode の文字の表 (' + (/AND ([\w.-]+)/.exec(lic)?.[1] || 'Unicode License') + ')');
  }
}
const sysroot = run('rustc', ['--print', 'sysroot']).trim();
const stdMit = fs.readFileSync(path.join(sysroot, 'share', 'doc', 'rust', 'licenses', 'MIT.txt'), 'utf8').replaceAll('\r\n', '\n').trim() + '\n';
if (!groups.has(stdMit)) groups.set(stdMit, []);
groups.get(stdMit).push('Rust の標準ライブラリ (core・alloc・std と、その中のメモリーの割り当て dlmalloc。MIT OR Apache-2.0。MIT を選ぶ。The Rust Project Contributors)');

const out = [NAME === 'jxl' ? '# 【追加 0.1018】rust/jxl (JPEG XL の復号) が使う crate の使用許諾。tools/jxl-licenses.mjs が書き、tools/jxl-jxr-pack.mjs が src/html/23-jxl-jxr-note.html に写す。'
  : `# 【追加 0.1193】rust/${NAME} (${WHAT}) が使う crate の使用許諾。node tools/jxl-licenses.mjs ${NAME} が書き、src/html/23-${NAME}-note.html にも同じ文を書く。`,
  '# 版は rust/Cargo.lock のとおり。二つ以上から選べるものは、GPL-3.0 と両立する MIT か BSD-3-Clause を選んだ。同じ文のものはまとめた。', ''];
for (const [text, names] of groups) out.push('---- ' + names.join(' / ') + ' ----', '', text);
fs.writeFileSync(path.join(root, 'rust', NAME, 'LICENSES.txt'), out.join('\n'));
console.log('rust/' + NAME + '/LICENSES.txt を書きました (crate ' + pkgs.length + ' 個、文 ' + groups.size + ' 種)');

// 【追加 0.1193】7z の部品は、HTML の中の注釈 (src/html/23-sevenz-note.html) もここで書く (大きさとハッシュは docs/wasm.txt から)
if (NAME === 'sevenz') {
  const rec = fs.readFileSync(path.join(root, 'docs', 'wasm.txt'), 'utf8').split('\n').find(l => l.startsWith('sevenz '));
  if (!rec) { console.error('docs/wasm.txt に sevenz の行がありません (npm run wasm -- --only sevenz を先に)'); process.exit(1); }
  const [, bytes, , sha] = rec.split(' ');
  const zv = pkgs.find(p => p.name === 'sevenz-rust2');
  const safe = (s) => s.replaceAll('-->', '-- >').replaceAll('<!--', '< !--');
  const body = safe(out.slice(3).join('\n').trim()) + '\n';
  fs.writeFileSync(path.join(root, 'src', 'html', '23-sevenz-note.html'), `    <!-- =================================================================================================
     【追加 0.1193】7z 書庫 (.7z) の展開部品。フォルダの中の 7z の目次を出すとき (src/common/archive/sevenz.ts) に初めて展開する。起動時には読まない。
     作り方は npm run wasm -- --only sevenz、使用許諾の文は node tools/jxl-licenses.mjs sevenz (このファイルもそれが書く)。

     ・sevenz-rust2 ${zv.version} (Apache-2.0。https://github.com/hasenbanck/sevenz-rust2。rust/patches/sevenz-rust2 に写し、wasm-bindgen などの依存を外した) と、その中の LZMA・LZMA2 (lzma-rust2、Apache-2.0)・
       PPMd (ppmd-rust、MIT-0)・BZip2 (libbz2-rs-sys、bzip2-1.0.6)・Deflate (flate2 + zlib-rs、MIT・Zlib) を、rust/sevenz の接続部と一緒に Rust で
       WebAssembly にしたもの (sevenz.wasm、${Number(bytes).toLocaleString()} バイト、SHA-256 ${sha}。使う crate の版は rust/Cargo.lock)。
       AES (暗号化)・書き込み・wasm-bindgen の部分は使っていない。
     ・【追加 0.12102】ZIP の BZip2・LZMA・XZ・PPMd・Zstandard の項目も、この部品で展開する (rust/sevenz/src/zipm.rs。src/common/archive/sevenz.ts)。
       Zstandard は ruzstd (MIT、https://github.com/KillingSpark/zstd-rs)、ほかは 7z と同じ展開器。二つ以上から選べる許諾は、GPL-3.0 と両立する MIT などを選んだ。

     使用許諾の全文 (同じ文のものはまとめた):

${body}    ================================================================================================= -->
`);
  console.log('src/html/23-sevenz-note.html を書きました');
}
// 【追加 0.2662】DocuWorks の部品も注釈 (src/html/23-xdw-note.html) をここで書く
if (NAME === 'xdw') {
  const rec = fs.readFileSync(path.join(root, 'docs', 'wasm.txt'), 'utf8').split('\n').find(l => l.startsWith('xdw '));
  if (!rec) { console.error('docs/wasm.txt に xdw の行がありません (npm run wasm -- --only xdw を先に)'); process.exit(1); }
  const [, bytes, , sha] = rec.split(' ');
  const core = pkgs.find(p => p.name === 'ezpzxdw-core');
  const safe = (s) => s.replaceAll('-->', '-- >').replaceAll('<!--', '< !--');
  const body = safe(out.slice(3).join('\n').trim()) + '\n';
  fs.writeFileSync(path.join(root, 'src', 'html', '23-xdw-note.html'), `    <!-- =================================================================================================
     【追加 0.2662】DocuWorks の文書 (.xdw)・バインダー (.xbd) の読み取り部品。DocuWorks のファイルを開くとき (src/app/formats/xdw/xdw-read.ts) に
     初めて展開する。起動時には読まない。作り方は npm run wasm -- --only xdw、使用許諾の文は node tools/jxl-licenses.mjs xdw (このファイルもそれが書く)。

     ・EZPZ File XDW の ezpzxdw-core ${core.version} (MIT。EZPZ File、https://github.com/ezpzfile/ezpzfile-xdw、コミット dfd9896) を rust/xdw/ezpzxdw-core に写し、
       rust/xdw の接続部 (ページの絵の JSON にする所は同じ作者の ezpzxdw-wasm から写した) と一緒に Rust で WebAssembly にしたもの
       (xdw.wasm、${Number(bytes).toLocaleString()} バイト、SHA-256 ${sha}。使う crate の版は rust/Cargo.lock)。書き込み・編集の部分は呼ばない。
       EZPZ File XDW は富士フイルムビジネスイノベーションとは関係がなく、DocuWorks の部品は使っていない (公開されている見本から形式を調べたもの)。
       「DocuWorks」は富士フイルムビジネスイノベーション株式会社の商標。

     使用許諾の全文 (同じ文のものはまとめた):

${body}    ================================================================================================= -->
`);
  console.log('src/html/23-xdw-note.html を書きました');
}
// 【追加 0.9711】Brotli を広げる部品も注釈 (src/html/23-brotli-note.html) をここで書く
if (NAME === 'brotli') {
  const rec = fs.readFileSync(path.join(root, 'docs', 'wasm.txt'), 'utf8').split('\n').find(l => l.startsWith('brotli '));
  if (!rec) { console.error('docs/wasm.txt に brotli の行がありません (npm run wasm -- --only brotli を先に)'); process.exit(1); }
  const [, bytes, , sha] = rec.split(' ');
  const dec = pkgs.find(p => p.name === 'brotli-decompressor');
  const safe = (s) => s.replaceAll('-->', '-- >').replaceAll('<!--', '< !--');
  const body = safe(out.slice(3).join('\n').trim()) + '\n';
  fs.writeFileSync(path.join(root, 'src', 'html', '23-brotli-note.html'), `    <!-- =================================================================================================
     【追加 0.9711】同梱の部品を Brotli から広げる部品。ほかの部品 (Office・PDF・3D・IFC など) を初めて使うときに展開し、その部品を広げる
     (src/common/wasm/brotli.ts)。起動時には読まない。作り方は npm run wasm -- --only brotli、使用許諾の文は node tools/jxl-licenses.mjs brotli (このファイルもそれが書く)。

     ・brotli-decompressor ${dec.version} (BSD-3-Clause OR MIT。Dropbox, Inc.、https://github.com/dropbox/rust-brotli-decompressor) を、rust/brotli の接続部と
       一緒に Rust で WebAssembly にしたもの (brotli.wasm、${Number(bytes).toLocaleString()} バイト、SHA-256 ${sha}。使う crate の版は rust/Cargo.lock)。
       Brotli の形式は RFC 7932。二つ以上から選べる許諾は、GPL-3.0 と両立する BSD-3-Clause などを選んだ。

     使用許諾の全文 (同じ文のものはまとめた):

${body}    ================================================================================================= -->
`);
  console.log('src/html/23-brotli-note.html を書きました');
}
// 【追加 0.9931】計算の芯 (rust/kernels) が使う第三者の crate の注釈 (src/html/23-kernels-crates-note.html) もここで書く
if (NAME === 'kernels') {
  const rec = fs.readFileSync(path.join(root, 'docs', 'wasm.txt'), 'utf8').split('\n').find(l => l.startsWith('kernels '));
  if (!rec) { console.error('docs/wasm.txt に kernels の行がありません (npm run wasm -- --only kernels を先に)'); process.exit(1); }
  const [, bytes, , sha] = rec.split(' ');
  const list = pkgs.map(p => `${p.name} ${p.version} (${p.license})`).join('・');
  const safe = (s) => s.replaceAll('-->', '-- >').replaceAll('<!--', '< !--');
  const body = safe(out.slice(3).join('\n').trim()) + '\n';
  fs.writeFileSync(path.join(root, 'src', 'html', '23-kernels-crates-note.html'), `    <!-- =================================================================================================
     【追加 0.9931】計算の芯 (rust/kernels、id="qd-kernels-pack"。19-kernels-note) に組み込んだ第三者の Rust の crate の使用許諾。
     作り方は npm run wasm -- --only kernels、使用許諾の文は node tools/jxl-licenses.mjs kernels (このファイルもそれが書く)。

     ・YAML の字句と構文の読み取りに saphyr-parser (Ethiraric ほか、https://github.com/saphyr-rs/saphyr) を使う (src/app/formats/data/yaml-wasm.ts →
       rust/kernels/src/base/yaml.rs)。0.9925 までは js-yaml (MIT) を使っていた。
     ・【追加 0.9951】Deflate・Deflate64 の展開に zlib-rs (zlib を Rust に移したもの、https://github.com/trifectatechfoundation/zlib-rs) と
       deflate64 (https://github.com/anatawa12/deflate64-rs) を使う (rust/kernels/src/codec/inflate.rs)。0.9943 までは自前の展開だった。
     ・【追加 0.9952】SHA-256・MD5・SHA-1・Blowfish CFB・Argon2id に RustCrypto の crate (sha2・md-5・sha1・blowfish・cfb-mode・argon2、https://github.com/RustCrypto)、
       CRC-32 に crc32fast (https://github.com/srijs/rust-crc32fast) を使う。0.9951 までは自前の計算だった (RC4 と Excel の XOR は今も自前)。
     ・【追加 0.10041】文字コードの読み (Shift_JIS・EUC-JP・ISO-2022-JP・UTF-16 ほか) に encoding_rs (Mozilla、https://github.com/hsivonen/encoding_rs) を使う
       (rust/kernels/src/base/textdec.rs)。WHATWG Encoding の表を含む (BSD-3-Clause)。0.10031 までは Shift_JIS だけ自前の表、ほかはブラウザの TextDecoder を呼んでいた。
     ・【追加 0.10715】座標系の名前の全角の字を直す NFKC に unicode-normalization (https://github.com/unicode-rs/unicode-normalization) を使う
       (rust/kernels/src/geo/cs_name.rs)。Unicode の表を含む (Unicode License)。0.10714 までは JS の String.prototype.normalize を使っていた。
     ・【追加 0.10812】3D の切り口のふた (閉じた輪を三角形にする) に earcut (https://github.com/georust/earcut、mapbox の earcut の Rust 版) を使う
       (rust/kernels/src/mesh/cut.rs)。
     ・【追加 0.12101】Outlook のメール (.msg) の器 (複合文書) の読み取りに cfb (https://github.com/mdsteele/rust-cfb)、圧縮した RTF の本文の展開に
       compressed-rtf (Microsoft、https://github.com/microsoft/compressed-rtf) を使う (rust/kernels/src/base/msg.rs)。
     ・【追加 0.12391】crate ではないが、青空文庫の外字の説明 (「木＋○」など) を字にする漢字の部品の表 (rust/kernels/src/book/ids.bin) は、
       CJKVI Database の ids.txt (Copyright (c) 2014-2017 CJKVI Database、CHISE IDS Database をもとにしたもの、GPL-2.0 以降、https://github.com/cjkvi/cjkvi-ids)
       から使う範囲の字を tools/ids-pack.mjs で詰めたもの。Qolédé は GPL-3.0 で配る。
     ・組み込んだ crate: ${list}
       (kernels.wasm、${Number(bytes).toLocaleString()} バイト、SHA-256 ${sha}。使う crate の版は rust/Cargo.lock)。
       組み立てのときだけ動く proc-macro (thiserror-impl・syn など) は wasm に入らないので除いた。二つ以上から選べる許諾は、GPL-3.0 と両立する MIT を選んだ。

     使用許諾の全文 (同じ文のものはまとめた):

${body}    ================================================================================================= -->
`);
  console.log('src/html/23-kernels-crates-note.html を書きました');
}
// 【追加 0.10001】Markdown の整形部品 (rust/md) の注釈 (src/html/23-md-note.html) もここで書く。
// rust/md の描き手は markdown-it とその部品 (JS) の規則を Rust に写したものなので、それらの許諾の文も載せる
// (devDependencies に残した node_modules の LICENSE から読む。比べる試験にも使う版)
if (NAME === 'md') {
  const rec = fs.readFileSync(path.join(root, 'docs', 'wasm.txt'), 'utf8').split('\n').find(l => l.startsWith('md '));
  if (!rec) { console.error('docs/wasm.txt に md の行がありません (npm run wasm -- --only md を先に)'); process.exit(1); }
  const [, bytes, , sha] = rec.split(' ');
  const cm = pkgs.find(p => p.name === 'comrak');
  const list = pkgs.map(p => `${p.name} ${p.version} (${p.license})`).join('・');
  const JS = [
    ['markdown-it', 'HTML の書き方・行き先の確かめ (validateLink)・URL の整え (normalizeLink)'],
    ['linkify-it', 'URL・メールの切り出し (rust/md/src/linkify.rs)'],
    ['mdurl', 'URL の分け方・符号化 (rust/md/src/url.rs)'],
    ['uc.micro', '句読点などの字の表 (rust/md/src/uc_p.rs)'],
    ['punycode.js', '国際化ドメイン名の変換 (rust/md/src/url.rs)'],
    ['markdown-it-footnote', '脚注の書き方'],
    ['markdown-it-task-lists', 'チェックボックスの書き方'],
  ];
  const jsText = JS.map(([n, what]) => {
    const dir = path.join(root, 'node_modules', n);
    const v = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version;
    const f = ['LICENSE', 'LICENSE.txt', 'LICENSE-MIT.txt', 'LICENSE.md'].map(x => path.join(dir, x)).find(x => fs.existsSync(x));
    if (!f) { console.error(n + ' の許諾の文が見つかりません (npm ci を先に)'); process.exit(1); }
    const lic = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).license;
    return `---- ${n} ${v} (${lic}。${what}) ----\n\n` + fs.readFileSync(f, 'utf8').replaceAll('\r\n', '\n').trim() + '\n';
  }).join('\n');
  const safe = (s) => s.replaceAll('-->', '-- >').replaceAll('<!--', '< !--');
  const body = safe(out.slice(3).join('\n').trim() + '\n\n' + jsText.trim()) + '\n';
  fs.writeFileSync(path.join(root, 'src', 'html', '23-md-note.html'), `    <!-- =================================================================================================
     【追加 0.10001】Markdown (.md) の整形部品。Markdown のファイルを開くとき (src/app/formats/text/md-render.ts) に初めて展開する。起動時には読まない。
     作り方は npm run wasm -- --only md、使用許諾の文は node tools/jxl-licenses.mjs md (このファイルもそれが書く)。

     ・comrak ${cm.version} (BSD-2-Clause。Comrak contributors、https://github.com/kivikakk/comrak) を rust/patches/comrak に写して直し (README_qolede.txt)、
       rust/md の描き手と一緒に Rust で WebAssembly にしたもの (md.wasm、${Number(bytes).toLocaleString()} バイト、SHA-256 ${sha}。使う crate の版は rust/Cargo.lock)。
     ・組み込んだ crate: ${list}
       組み立てのときだけ動く proc-macro (fearless_simd_macros・syn など) は wasm に入らないので除いた。
     ・0.9992 までは markdown-it 15.1.0 と追加部品 (cjk-friendly・task-lists・footnote) を使っていた。同じ HTML を出すように、描き手は
       markdown-it・linkify-it・mdurl・uc.micro・punycode.js・markdown-it-footnote・markdown-it-task-lists の規則を Rust に写した (下にそれらの許諾の文も載せる)。

     使用許諾の全文 (同じ文のものはまとめた):

${body}    ================================================================================================= -->
`);
  console.log('src/html/23-md-note.html を書きました');
}
// 【追加 0.10011】LAZ の部品も注釈 (src/html/23-laszip-note.html) をここで書く
if (NAME === 'laszip') {
  const rec = fs.readFileSync(path.join(root, 'docs', 'wasm.txt'), 'utf8').split('\n').find(l => l.startsWith('laszip '));
  if (!rec) { console.error('docs/wasm.txt に laszip の行がありません (npm run wasm -- --only laszip を先に)'); process.exit(1); }
  const [, bytes, , sha] = rec.split(' ');
  const laz = pkgs.find(p => p.name === 'laz');
  const safe = (s) => s.replaceAll('-->', '-- >').replaceAll('<!--', '< !--');
  const body = safe(out.slice(3).join('\n').trim()) + '\n';
  fs.writeFileSync(path.join(root, 'src', 'html', '23-laszip-note.html'), `    <!-- =================================================================================================
     【追加 0.10011】LAZ (LASzip で圧縮した LAS) の点群を展開する部品。LAZ・COPC を開くとき (src/common/archive/laszip.ts、src/app/formats/points/point-read.ts) に
     初めて展開する。起動時には読まない。作り方は npm run wasm -- --only laszip、使用許諾の文は node tools/jxl-licenses.mjs laszip (このファイルもそれが書く)。
     0.10010 までは laz-perf 0.0.7 (Apache-2.0、C++ を Emscripten で WASM にしたもの)。

     ・laz ${laz.version} (laz-rs。Apache-2.0。Thomas Montaigu、https://github.com/tmontaigu/laz-rs。LASzip (rapidlasso GmbH、Martin Isenburg) を Rust に写したもの) と
       その依存を、rust/laszip の接続部と一緒に Rust で WebAssembly にしたもの (laszip.wasm、${Number(bytes).toLocaleString()} バイト、SHA-256 ${sha}。
       使う crate の版は rust/Cargo.lock)。並列 (rayon) の部分は使っていない。二つ以上から選べる許諾は、GPL-3.0 と両立する MIT を選んだ。

     使用許諾の全文 (同じ文のものはまとめた):

${body}    ================================================================================================= -->
`);
  console.log('src/html/23-laszip-note.html を書きました');
}
// 【追加 0.10758】.ppt の読み取りの部品も注釈 (src/html/23-ppt-note.html) をここで書く
if (NAME === 'ppt') {
  const rec = fs.readFileSync(path.join(root, 'docs', 'wasm.txt'), 'utf8').split('\n').find(l => l.startsWith('ppt '));
  if (!rec) { console.error('docs/wasm.txt に ppt の行がありません (npm run wasm -- --only ppt を先に)'); process.exit(1); }
  const [, bytes, , sha] = rec.split(' ');
  const list = pkgs.map(p => `${p.name} ${p.version} (${p.license})`).join('・');
  const safe = (s) => s.replaceAll('-->', '-- >').replaceAll('<!--', '< !--');
  const body = safe(out.slice(3).join('\n').trim()) + '\n';
  fs.writeFileSync(path.join(root, 'src', 'html', '23-ppt-note.html'), `    <!-- =================================================================================================
     【追加 0.10758】PowerPoint 97-2003 (.ppt・.pps・.pot) の予備の読み取り。表示用ライブラリ (@silurus/ooxml-legacy-office) が開けなかった
     .ppt を開くとき (src/app/formats/office/ppt-fallback.ts・ppt-wasm.ts) に初めて展開する。起動時には読まない。
     作り方は npm run wasm -- --only ppt、使用許諾の文は node tools/jxl-licenses.mjs ppt (このファイルもそれが書く)。

     ・rust/ppt は、公開の仕様 ([MS-PPT]・[MS-ODRAW]・[MS-CFB]・[MS-OFFCRYPTO]・Inside Macintosh の QuickDraw の PICT) から自前で書いた
       読み取りと描き手 (スライドを SVG にする) で、Qolédé の一部 (GPL-3.0)。WebAssembly にしたもの (ppt.wasm、${Number(bytes).toLocaleString()} バイト、
       SHA-256 ${sha}。使う crate の版は rust/Cargo.lock)。図形の形の定義は rust/kernels の preset_shapes.txt (23-kernels-crates の注釈) を使う。
     ・組み込んだ crate: ${list}
     ・0.10757 までは @file-viewer/ppt 1.0.2 (Apache-2.0、0.1082 から) と @web-ppt/core 0.9.0-beta.6 (MIT、0.8511 から) を同梱していた。
       今は同梱しない (作るときの見比べ tools/ppt-yardstick.mjs にだけ使う)。

     使用許諾の全文 (同じ文のものはまとめた):

${body}    ================================================================================================= -->
`);
  console.log('src/html/23-ppt-note.html を書きました');
}
// 【追加 0.10012】Draco の部品も注釈 (src/html/23-draco-note.html) をここで書く
if (NAME === 'draco') {
  const rec = fs.readFileSync(path.join(root, 'docs', 'wasm.txt'), 'utf8').split('\n').find(l => l.startsWith('draco '));
  if (!rec) { console.error('docs/wasm.txt に draco の行がありません (npm run wasm -- --only draco を先に)'); process.exit(1); }
  const [, bytes, , sha] = rec.split(' ');
  const dc = pkgs.find(p => p.name === 'draco-core');
  const safe = (s) => s.replaceAll('-->', '-- >').replaceAll('<!--', '< !--');
  const body = safe(out.slice(3).join('\n').trim()) + '\n';
  fs.writeFileSync(path.join(root, 'src', 'html', '23-draco-note.html'), `    <!-- =================================================================================================
     【追加 0.1423】glTF の Draco 圧縮 (KHR_draco_mesh_compression) を戻す部品。その glTF を開いたとき (src/mesh/draco.ts、3D メッシュの Worker の中)
     に初めて展開する。起動時には読まない。作り方は npm run wasm -- --only draco、使用許諾の文は node tools/jxl-licenses.mjs draco (このファイルもそれが書く)。
     【変更 0.10012】0.10011 までは draco3dgltf 1.5.9 (Google の Draco の C++ を Emscripten で WASM にしたもの、Apache-2.0)。

     ・draco-core ${dc.version} (Apache-2.0。https://github.com/Filyus/draco-rust。Google の Draco 1.5.9 (The Draco Authors、Apache-2.0、
       https://github.com/google/draco) を純 Rust に写したもの。crate の包みに許諾の文が無いので、リポジトリの LICENSE を rust/draco/licenses に写した) の
       復号だけと、その依存を、rust/draco の接続部と一緒に Rust で WebAssembly にしたもの (draco.wasm、${Number(bytes).toLocaleString()} バイト、
       SHA-256 ${sha}。使う crate の版は rust/Cargo.lock)。二つ以上から選べる許諾は、GPL-3.0 と両立する MIT を選んだ。

     使用許諾の全文 (同じ文のものはまとめた):

${body}    ================================================================================================= -->
`);
  console.log('src/html/23-draco-note.html を書きました');
}
// 【追加 0.12071】JPEG 2000 の部品も注釈 (src/html/23-jpx-note.html) をここで書く
if (NAME === 'jpx') {
  const rec = fs.readFileSync(path.join(root, 'docs', 'wasm.txt'), 'utf8').split('\n').find(l => l.startsWith('jpx '));
  if (!rec) { console.error('docs/wasm.txt に jpx の行がありません (npm run wasm -- --only jpx を先に)'); process.exit(1); }
  const [, bytes, , sha] = rec.split(' ');
  const jp = pkgs.find(p => p.name === 'rusty_jpx');
  const safe = (s) => s.replaceAll('-->', '-- >').replaceAll('<!--', '< !--');
  const body = safe(out.slice(3).join('\n').trim()) + '\n';
  fs.writeFileSync(path.join(root, 'src', 'html', '23-jpx-note.html'), `    <!-- =================================================================================================
     【追加 0.12071】大きな JPEG 2000 を縮めた解像度で復号する部品。その画像を開いたとき (src/app/formats/image/jpx-reduce.ts) に初めて展開する。
     起動時には読まない。作り方は npm run wasm -- --only jpx、使用許諾の文は node tools/jxl-licenses.mjs jpx (このファイルもそれが書く)。
     0.12061 までは OpenJPEG を Emscripten で WASM にした @cornerstonejs/codec-openjpeg。

     ・rusty_jpx ${jp.version} (Apache-2.0。https://github.com/Remade-With-Rust/remade_ffmpeg_rs) を、rust/jpx の接続部と一緒に Rust で
       WebAssembly にしたもの (jpx.wasm、${Number(bytes).toLocaleString()} バイト、SHA-256 ${sha}。使う crate の版は rust/Cargo.lock)。

     使用許諾の全文 (同じ文のものはまとめた):

${body}    ================================================================================================= -->
`);
  console.log('src/html/23-jpx-note.html を書きました');
}
// 【追加 0.12371】TeX・DVI の部品も注釈 (src/html/23-tex-note.html) をここで書く。字体 (AMSFonts) の許諾の文も同じ注釈に入れる
if (NAME === 'tex') {
  const rec = fs.readFileSync(path.join(root, 'docs', 'wasm.txt'), 'utf8').split('\n').find(l => l.startsWith('tex '));
  if (!rec) { console.error('docs/wasm.txt に tex の行がありません (npm run wasm -- --only tex を先に)'); process.exit(1); }
  const [, bytes, , sha] = rec.split(' ');
  const mc = pkgs.find(p => p.name === 'math-core');
  const safe = (s) => s.replaceAll('-->', '-- >').replaceAll('<!--', '< !--');
  const body = safe(out.slice(3).join('\n').trim()) + '\n';
  const ofl = safe(fs.readFileSync(path.join(root, 'rust', 'tex', 'OFL.txt'), 'utf8').replaceAll('\r\n', '\n').trim()) + '\n';
  fs.writeFileSync(path.join(root, 'src', 'html', '23-tex-note.html'), `    <!--! =================================================================================================
     【追加 0.12371】TeX・LaTeX の文書と DVI の表示部品。そのファイルを開いたとき (src/app/formats/tex/tex-wasm.ts) に初めて展開する。起動時には読まない。
     作り方は npm run wasm -- --only tex、使用許諾の文は node tools/jxl-licenses.mjs tex (このファイルもそれが書く)。

     ・DVI を PDF に組み直す所と LaTeX の文書を HTML にする所は自前 (rust/tex)。数式を MathML にする所は math-core ${mc.version}
       (MIT。Hiromu Sugiura、Thomas MK、https://github.com/tmke8/math-core)。Rust で WebAssembly にしたもの
       (tex.wasm、${Number(bytes).toLocaleString()} バイト、SHA-256 ${sha}。使う crate の版は rust/Cargo.lock)。
     ・DVI の欧文と数式の字体は AMSFonts 3.04 の Computer Modern など 62 書体 (Type 1。SIL Open Font License 1.1。American Mathematical Society、
       https://ctan.org/pkg/amsfonts)。DVI を開いたときだけ展開する。字の形は変えていない (tools/tex-fonts.mjs がまとめた)。

     使用許諾の全文 (同じ文のものはまとめた):

${body}
---- AMSFonts の字体 (SIL Open Font License 1.1) ----

${ofl}    ================================================================================================= -->
`);
  console.log('src/html/23-tex-note.html を書きました');
}
