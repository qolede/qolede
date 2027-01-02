// 【追加 0.736】JPEG XL と JPEG XR の復号部品 (wasm と接続の JS) を、src/vendor/jxl・src/vendor/jxr に Brotli + base64 (【変更 0.9712】0.9711 までは gzip) で置き、使用許諾の注釈を作る。
//   node tools/jxl-jxr-pack.mjs     (node_modules の @kreijstal/jxrlib-wasm から作る。package.json で版を固定している)
// 【変更 0.1018】JPEG XL は @jsquash/jxl をやめ、rust/jxl (jxl-rs) を npm run wasm -- --only jxl で src/vendor/jxl に置く。
// ここでは JPEG XL の注釈だけを作る (大きさとハッシュは docs/wasm.txt、使用許諾は rust/jxl/LICENSES.txt から)。
// JPEG XR の接続の JS は書き換えずに入れる (ES モジュールで export default を持つ)。
// 部品の呼び方は src/app/formats/image/jxl-jxr.ts。版が台帳 (src/common/lib-patches.mjs) と違えば、何も書かずに止まる。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { root, srcDir } from './assemble.mjs';
import { JXL_RS, JXRLIB_WASM } from '../src/common/lib-patches.mjs';
import { encodePack } from './pack-codec.mjs';   // 【追加 0.9712】

const nm = path.join(root, 'node_modules');
const jxrPkg = path.join(nm, '@kreijstal', 'jxrlib-wasm');
const verOf = (p) => JSON.parse(fs.readFileSync(path.join(p, 'package.json'), 'utf8')).version;   // パッケージの版
if (verOf(jxrPkg) !== JXRLIB_WASM.version) throw new Error('@kreijstal/jxrlib-wasm の版が台帳と違います: ' + verOf(jxrPkg) + ' と ' + JXRLIB_WASM.version);

const read = (p) => fs.readFileSync(p);   // ファイルの中身
const text = (p) => fs.readFileSync(p, 'utf8').replaceAll('\r\n', '\n');   // ファイルの文字 (改行は LF にそろえる)
const jxrGlue = text(path.join(jxrPkg, 'jxrlib.mjs'));
const jxrWasm = read(path.join(jxrPkg, 'jxrlib.wasm'));
if (!/export default createJxrlib\s*;?\s*$/.test(jxrGlue)) throw new Error('jxrlib.mjs の末尾に export default createJxrlib がありません');
for (const [n, s] of [['jxrlib.mjs', jxrGlue]]) {
  if (/<script|<!--/i.test(s)) throw new Error(n + ' に HTML の読み方を変える文字があります');
}
// jxrlib の BUILDINFO に書かれたハッシュと合うか (作り直した部品が入れ替わっていないか)
const buildInfo = text(path.join(jxrPkg, 'BUILDINFO'));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');   // SHA-256 (16 進)
for (const [n, b] of [['jxrlib.mjs', read(path.join(jxrPkg, 'jxrlib.mjs'))], ['jxrlib.wasm', jxrWasm]]) {
  if (!buildInfo.includes(sha(b) + '  ' + n)) throw new Error(n + ' のハッシュが BUILDINFO と合いません');
}

// Brotli + base64 にして src/vendor/<dir> に置く
const pack = (dir, name, buf) => {
  const out = path.join(srcDir, 'vendor', dir);
  fs.mkdirSync(out, { recursive: true });
  const packed = encodePack(buf);   // 【変更 0.9712】gzip から Brotli に (tools/pack-codec.mjs)
  fs.writeFileSync(path.join(out, name), packed);
  console.log(dir + '/' + name + ': ' + buf.length.toLocaleString() + ' → ' + (packed.startsWith('UURCU') ? 'Brotli' : 'gzip') + ' + base64 ' + packed.length.toLocaleString() + ' バイト');
};
pack('jxr', 'jxrlib.glue.br.b64.txt', Buffer.from(jxrGlue));
pack('jxr', 'jxrlib.wasm.br.b64.txt', jxrWasm);

// 注釈 (<!-- -->) の中に入れるので、注釈を閉じる・開く並びを崩す
const safe = (s) => s.replaceAll('-->', '-- >').replaceAll('<!--', '< !--');
// JPEG XL: rust/jxl の記録 (docs/wasm.txt の jxl の行) と、crate の使用許諾 (tools/jxl-licenses.mjs が書いたもの)
const jxlRec = text(path.join(root, 'docs', 'wasm.txt')).split('\n').find(l => l.startsWith('jxl '));
if (!jxlRec) throw new Error('docs/wasm.txt に jxl の行がありません (npm run wasm -- --only jxl を先に)');
const [, jxlBytes, , jxlSha] = jxlRec.split(' ');
const lockText = text(path.join(root, 'rust', 'Cargo.lock'));
if (!new RegExp('name = "jxl"\nversion = "' + JXL_RS.version.replaceAll('.', '\\.') + '"').test(lockText)) throw new Error('rust/Cargo.lock の jxl (jxl-rs) の版が台帳と違います');
const jxlLicenses = safe(text(path.join(root, 'rust', 'jxl', 'LICENSES.txt')).replace(/^#.*\n/gm, '').trim()) + '\n';
const jxrLicense = safe(text(path.join(jxrPkg, 'LICENSES', 'jxrlib-LICENSE')));

fs.writeFileSync(path.join(srcDir, 'html', '23-jxl-jxr-note.html'), `    <!-- =================================================================================================
     【追加 0.736】JPEG XL と JPEG XR の復号部品。どちらも、そのファイルを開いたとき (src/app/formats/image/jxl-jxr.ts) に初めて展開する。起動時には読まない。作り方は tools/jxl-jxr-pack.mjs。

     ・JPEG XL: 【変更 0.1018】jxl-rs ${JXL_RS.version} (crate 名は jxl。BSD-3-Clause。JPEG XL の作者たち、https://github.com/libjxl/jxl-rs) と、ICC の色の変換の
       jxl_cms・moxcms (moxcms は BSD-3-Clause OR Apache-2.0。Radzivon Bartoshyk、https://github.com/awxkee/moxcms) を、rust/jxl の接続部と一緒に Rust で
       WebAssembly にしたもの (jxl.wasm、${Number(jxlBytes).toLocaleString()} バイト、SHA-256 ${jxlSha}。作り方は npm run wasm -- --only jxl、使う crate の版は rust/Cargo.lock)。
       前は jxl-oxide 0.12.6、0.1017 までは @jsquash/jxl 1.3.0 (中身は 2022-01 の libjxl) だった。
     ・JPEG XR: ${JXRLIB_WASM.name} ${JXRLIB_WASM.version} (BSD-2-Clause。https://www.npmjs.com/package/@kreijstal/jxrlib-wasm)。
       Microsoft の jxrlib 1.1 (https://github.com/4creators/jxrlib のコミット f7521879862b9085318e814c6157490dd9dbbdb4) の復号の部分を Emscripten で WASM にしたもの
       (jxrlib.wasm、${jxrWasm.length.toLocaleString()} バイト、SHA-256 ${sha(jxrWasm)}、と接続の JS の jxrlib.mjs。作り方は包みの build/build.sh)。
       書き換えずに Brotli + base64 にして src/vendor/jxr に置く。
     使用許諾は次のとおり。JPEG XL の部品が使う crate は、二つ以上から選べるものは GPL-3.0 と両立する MIT か BSD-3-Clause を選んだ。

 ==== JPEG XL (rust/jxl) が使う crate (rust/jxl/LICENSES.txt) ====

${jxlLicenses}
 ---- ${JXRLIB_WASM.name} ${JXRLIB_WASM.version} / jxrlib 1.1 (LICENSES/jxrlib-LICENSE) ----

${jxrLicense}
     ================================================================================================= -->
`);
console.log('src/html/23-jxl-jxr-note.html を書きました');
