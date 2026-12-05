// 【追加 0.1122】ブラウザで読めない JPEG (算術符号・可逆など) の予備の復号部品を、src/vendor/ljt に gzip + base64 で置き、使用許諾の注釈を作る。
//   node tools/ljt-pack.mjs     (node_modules の @cornerstonejs/codec-libjpeg-turbo-8bit から作る。package.json で版を固定している)
// 部品は libjpeg-turbo を Emscripten で WASM にした復号だけの版 (libjpegturbowasm_decode.js・.wasm)。接続の JS は CommonJS の形なので、
// 末尾に「export default libjpegturbowasm_decode;」を 1 行足して ES モジュールとして読めるようにする (ほかは書き換えない)。
// 使用許諾の全文は tools/licenses/ (cornerstonejs/codecs の LICENSE と、libjpeg-turbo の LICENSE.md・README.ijg) から入れる。
// 部品の呼び方は src/app/formats/image/jpeg-fallback.ts。版が台帳 (src/common/lib-patches.mjs) と違えば、何も書かずに止まる。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { root, srcDir } from './assemble.mjs';
import { LIBJPEG_TURBO } from '../src/common/lib-patches.mjs';

const pkg = path.join(root, 'node_modules', '@cornerstonejs', 'codec-libjpeg-turbo-8bit');
const ver = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8')).version;
if (ver !== LIBJPEG_TURBO.version) throw new Error(LIBJPEG_TURBO.name + ' の版が台帳と違います: ' + ver + ' と ' + LIBJPEG_TURBO.version);
const text = (p) => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const glue0 = text(path.join(pkg, 'dist', 'libjpegturbowasm_decode.js'));
const wasm = fs.readFileSync(path.join(pkg, 'dist', 'libjpegturbowasm_decode.wasm'));
if (!/^\s*var libjpegturbowasm_decode = \(\(\) => \{/.test(glue0)) throw new Error('接続の JS の頭が想定と違います');
if (/<script|<!--/i.test(glue0)) throw new Error('接続の JS に HTML の読み方を変える文字があります');
if (/new Function|\beval\(/.test(glue0)) throw new Error('接続の JS が eval・new Function を使っています (CSP で動かない)');
const glue = glue0.replace(/\s*$/, '\n') + 'export default libjpegturbowasm_decode;\n';
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

const pack = (name, buf) => {
  const out = path.join(srcDir, 'vendor', 'ljt');
  fs.mkdirSync(out, { recursive: true });
  const gz = zlib.gzipSync(buf, { level: 9 });
  fs.writeFileSync(path.join(out, name), gz.toString('base64') + '\n');
  console.log('ljt/' + name + ': ' + buf.length.toLocaleString() + ' → gzip ' + gz.length.toLocaleString() + ' バイト');
};
pack('ljt.glue.gz.b64.txt', Buffer.from(glue));
pack('ljt.wasm.gz.b64.txt', wasm);

const safe = (s) => s.replace(/-->/g, '-- >').replace(/<!--/g, '< !--').trim() + '\n';
const lic = (n) => safe(text(path.join(root, 'tools', 'licenses', n)));
fs.writeFileSync(path.join(srcDir, 'html', '23-libjpeg-turbo-note.html'), `    <!-- =================================================================================================
     【追加 0.1122】ブラウザで読めない JPEG (算術符号・可逆 JPEG など) の予備の復号部品。そのファイルを開いたとき
     (src/app/formats/image/jpeg-fallback.ts) に初めて展開する。起動時には読まない。作り方は tools/ljt-pack.mjs。

     ・${LIBJPEG_TURBO.name} ${LIBJPEG_TURBO.version} (包みの記載は ISC、元のリポジトリ https://github.com/cornerstonejs/codecs の LICENSE は MIT。
       Open Health Imaging Foundation)。libjpeg-turbo 3.x (IJG・BSD-3-Clause・zlib。https://libjpeg-turbo.org/) を Emscripten で WASM にした、復号だけの版
       (libjpegturbowasm_decode.wasm、${wasm.length.toLocaleString()} バイト、SHA-256 ${sha(wasm)}、と接続の JS の libjpegturbowasm_decode.js)。
       接続の JS の末尾に export default を 1 行足しただけで、ほかは書き換えずに gzip + base64 にして src/vendor/ljt に置く。
     この部品は、一部に Independent JPEG Group のソフトウェアを使っています (This software is based in part on the work of the Independent JPEG Group)。
     使用許諾は次のとおり。

 ---- cornerstonejs/codecs (LICENSE) ----

${lic('cornerstonejs-codecs-LICENSE')}
 ---- libjpeg-turbo (LICENSE.md) ----

${lic('libjpeg-turbo-LICENSE.md')}
 ---- libjpeg-turbo (README.ijg、IJG の使用許諾) ----

${lic('libjpeg-turbo-README.ijg')}
     ================================================================================================= -->
`);
console.log('src/html/23-libjpeg-turbo-note.html を書きました');
