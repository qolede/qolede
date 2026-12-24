// 【追加 0.1123】大きな JPEG 2000 を縮めた解像度で復号する部品 (OpenJPEG) を、src/vendor/oj に Brotli + base64 (【変更 0.9712】0.9711 までは gzip) で置き、使用許諾の注釈を作る。
//   node tools/oj-pack.mjs     (node_modules の @cornerstonejs/codec-openjpeg から作る。package.json で版を固定している)
// 部品は OpenJPEG を Emscripten で WASM にした復号だけの版 (openjpegwasm_decode.js・.wasm)。接続の JS は CommonJS の形なので、
// 末尾に「export default OpenJPEGWASM;」を 1 行足して ES モジュールとして読めるようにする (ほかは書き換えない)。
// 使用許諾の全文は tools/licenses/ (cornerstonejs/codecs の LICENSE と、OpenJPEG の LICENSE) から入れる。
// 部品の呼び方は src/app/formats/image/jpx-reduce.ts。版が台帳 (src/common/lib-patches.mjs) と違えば、何も書かずに止まる。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { root, srcDir } from './assemble.mjs';
import { OPENJPEG } from '../src/common/lib-patches.mjs';
import { encodePack } from './pack-codec.mjs';   // 【追加 0.9712】

const pkg = path.join(root, 'node_modules', '@cornerstonejs', 'codec-openjpeg');
const ver = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8')).version;
if (ver !== OPENJPEG.version) throw new Error(OPENJPEG.name + ' の版が台帳と違います: ' + ver + ' と ' + OPENJPEG.version);
const text = (p) => fs.readFileSync(p, 'utf8').replaceAll('\r\n', '\n');   // ファイルの文字 (改行は LF にそろえる)
const glue0 = text(path.join(pkg, 'dist', 'openjpegwasm_decode.js'));
const wasm = fs.readFileSync(path.join(pkg, 'dist', 'openjpegwasm_decode.wasm'));
if (!/^\s*var OpenJPEGWASM = \(\(\) => \{/.test(glue0)) throw new Error('接続の JS の頭が想定と違います');
if (/<script|<!--/i.test(glue0)) throw new Error('接続の JS に HTML の読み方を変える文字があります');
if (/new Function|\beval\(/.test(glue0)) throw new Error('接続の JS が eval・new Function を使っています (CSP で動かない)');
const glue = glue0.replace(/\s*$/, '\n') + 'export default OpenJPEGWASM;\n';
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');   // SHA-256 (16 進)

// Brotli + base64 にして src/vendor/oj に置く
const pack = (name, buf) => {
  const out = path.join(srcDir, 'vendor', 'oj');
  fs.mkdirSync(out, { recursive: true });
  const packed = encodePack(buf);   // 【変更 0.9712】gzip から Brotli に (tools/pack-codec.mjs)
  fs.writeFileSync(path.join(out, name), packed);
  console.log('oj/' + name + ': ' + buf.length.toLocaleString() + ' → Brotli + base64 ' + packed.length.toLocaleString() + ' バイト');
};
pack('oj.glue.br.b64.txt', Buffer.from(glue));
pack('oj.wasm.br.b64.txt', wasm);

// 注釈 (<!-- -->) の中に入れるので、注釈を閉じる・開く並びを崩す
const safe = (s) => s.replaceAll('-->', '-- >').replaceAll('<!--', '< !--').trim() + '\n';
const lic = (n) => safe(text(path.join(root, 'tools', 'licenses', n)));   // 使用許諾の文
fs.writeFileSync(path.join(srcDir, 'html', '23-openjpeg-note.html'), `    <!-- =================================================================================================
     【追加 0.1123】大きな JPEG 2000 (オルソ画像など) を、縮めた解像度で直接復号する部品。そのファイルを開いたとき
     (src/app/formats/image/jpx-reduce.ts) に初めて展開する。起動時には読まない。作り方は tools/oj-pack.mjs。

     ・${OPENJPEG.name} ${OPENJPEG.version} (元のリポジトリ https://github.com/cornerstonejs/codecs の LICENSE は MIT。
       Open Health Imaging Foundation)。OpenJPEG (BSD-2-Clause。https://github.com/uclouvain/openjpeg、cornerstonejs/openjpeg の写し) を
       Emscripten で WASM にした、復号だけの版 (openjpegwasm_decode.wasm、${wasm.length.toLocaleString()} バイト、SHA-256 ${sha(wasm)}、
       と接続の JS の openjpegwasm_decode.js)。接続の JS の末尾に export default を 1 行足しただけで、ほかは書き換えずに Brotli + base64 にして
       src/vendor/oj に置く。使用許諾は次のとおり。

 ---- cornerstonejs/codecs (LICENSE) ----

${lic('cornerstonejs-codecs-LICENSE')}
 ---- OpenJPEG (LICENSE) ----

${lic('openjpeg-LICENSE')}
     ================================================================================================= -->
`);
console.log('src/html/23-openjpeg-note.html を書きました');
