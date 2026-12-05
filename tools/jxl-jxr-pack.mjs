// 【追加 0.736】JPEG XL と JPEG XR の復号部品 (wasm と接続の JS) を、src/vendor/jxl・src/vendor/jxr に gzip + base64 で置き、使用許諾の注釈を作る。
//   node tools/jxl-jxr-pack.mjs     (node_modules の @jsquash/jxl と @kreijstal/jxrlib-wasm から作る。package.json で版を固定している)
// 接続の JS は、どちらも書き換えずに入れる (どちらも ES モジュールで export default を持つ)。
// JPEG XL は復号の部品 (codec/dec) だけ。符号化の部品 (codec/enc) は入れない。
// 部品の呼び方は src/app/formats/image/jxl-jxr.ts。版が台帳 (src/common/lib-patches.mjs) と違えば、何も書かずに止まる。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { root, srcDir } from './assemble.mjs';
import { JSQUASH_JXL, JXRLIB_WASM } from '../src/common/lib-patches.mjs';

const nm = path.join(root, 'node_modules');
const jxlPkg = path.join(nm, '@jsquash', 'jxl'), jxrPkg = path.join(nm, '@kreijstal', 'jxrlib-wasm');
const verOf = (p) => JSON.parse(fs.readFileSync(path.join(p, 'package.json'), 'utf8')).version;
if (verOf(jxlPkg) !== JSQUASH_JXL.version) throw new Error('@jsquash/jxl の版が台帳と違います: ' + verOf(jxlPkg) + ' と ' + JSQUASH_JXL.version);
if (verOf(jxrPkg) !== JXRLIB_WASM.version) throw new Error('@kreijstal/jxrlib-wasm の版が台帳と違います: ' + verOf(jxrPkg) + ' と ' + JXRLIB_WASM.version);

const read = (p) => fs.readFileSync(p);
const text = (p) => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const jxlGlue = text(path.join(jxlPkg, 'codec', 'dec', 'jxl_dec.js'));
const jxlWasm = read(path.join(jxlPkg, 'codec', 'dec', 'jxl_dec.wasm'));
const jxrGlue = text(path.join(jxrPkg, 'jxrlib.mjs'));
const jxrWasm = read(path.join(jxrPkg, 'jxrlib.wasm'));
if (!/export default Module;\s*$/.test(jxlGlue)) throw new Error('jxl_dec.js の末尾に export default Module がありません');
if (!/export default createJxrlib\s*;?\s*$/.test(jxrGlue)) throw new Error('jxrlib.mjs の末尾に export default createJxrlib がありません');
for (const [n, s] of [['jxl_dec.js', jxlGlue], ['jxrlib.mjs', jxrGlue]]) {
  if (/<script|<!--/i.test(s)) throw new Error(n + ' に HTML の読み方を変える文字があります');
}
// jxrlib の BUILDINFO に書かれたハッシュと合うか (作り直した部品が入れ替わっていないか)
const buildInfo = text(path.join(jxrPkg, 'BUILDINFO'));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
for (const [n, b] of [['jxrlib.mjs', read(path.join(jxrPkg, 'jxrlib.mjs'))], ['jxrlib.wasm', jxrWasm]]) {
  if (!buildInfo.includes(sha(b) + '  ' + n)) throw new Error(n + ' のハッシュが BUILDINFO と合いません');
}

const pack = (dir, name, buf) => {
  const out = path.join(srcDir, 'vendor', dir);
  fs.mkdirSync(out, { recursive: true });
  const gz = zlib.gzipSync(buf, { level: 9 });
  fs.writeFileSync(path.join(out, name), gz.toString('base64') + '\n');
  console.log(dir + '/' + name + ': ' + buf.length.toLocaleString() + ' → gzip ' + gz.length.toLocaleString() + ' → base64 ' + Math.ceil(gz.length / 3 * 4).toLocaleString() + ' バイト');
};
pack('jxl', 'jxl_dec.glue.gz.b64.txt', Buffer.from(jxlGlue));
pack('jxl', 'jxl_dec.wasm.gz.b64.txt', jxlWasm);
pack('jxr', 'jxrlib.glue.gz.b64.txt', Buffer.from(jxrGlue));
pack('jxr', 'jxrlib.wasm.gz.b64.txt', jxrWasm);

const safe = (s) => s.replace(/-->/g, '-- >').replace(/<!--/g, '< !--');
const jsquashLicense = safe(text(path.join(jxlPkg, 'LICENSE')));
const jxrLicense = safe(text(path.join(jxrPkg, 'LICENSES', 'jxrlib-LICENSE')));
// libjxl と skcms は npm の包みに使用許諾の文が入っていないので、上流の LICENSE の文 (BSD-3-Clause) をここに置く
const bsd3 = (holder) => `Copyright (c) ${holder}
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its
   contributors may be used to endorse or promote products derived from
   this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
`;

fs.writeFileSync(path.join(srcDir, 'html', '23-jxl-jxr-note.html'), `    <!-- =================================================================================================
     【追加 0.736】JPEG XL と JPEG XR の復号部品。どちらも、そのファイルを開いたとき (src/app/formats/image/jxl-jxr.ts) に初めて展開する。起動時には読まない。作り方は tools/jxl-jxr-pack.mjs。

     ・JPEG XL: ${JSQUASH_JXL.name} ${JSQUASH_JXL.version} (Apache-2.0。jSquash、https://github.com/jamsinclair/jSquash。Squoosh https://github.com/GoogleChromeLabs/squoosh の部品を元にしたもの) の
       復号の部品だけ (codec/dec/jxl_dec.wasm、${jxlWasm.length.toLocaleString()} バイト、SHA-256 ${sha(jxlWasm)}、と接続の JS の codec/dec/jxl_dec.js)。符号化の部品は含めない。
       WASM の中身は libjxl (BSD-3-Clause。JPEG XL Project Authors、https://github.com/libjxl/libjxl。特許については libjxl の PATENTS の無償の許諾)、
       skcms (BSD-3-Clause。Google、https://skia.googlesource.com/skcms)、Highway (Apache-2.0。Google、https://github.com/google/highway)、Emscripten の実行部 (MIT)。
     ・JPEG XR: ${JXRLIB_WASM.name} ${JXRLIB_WASM.version} (BSD-2-Clause。https://www.npmjs.com/package/@kreijstal/jxrlib-wasm)。
       Microsoft の jxrlib 1.1 (https://github.com/4creators/jxrlib のコミット f7521879862b9085318e814c6157490dd9dbbdb4) の復号の部分を Emscripten で WASM にしたもの
       (jxrlib.wasm、${jxrWasm.length.toLocaleString()} バイト、SHA-256 ${sha(jxrWasm)}、と接続の JS の jxrlib.mjs。作り方は包みの build/build.sh)。
     どれも書き換えずに gzip + base64 にして src/vendor/jxl・src/vendor/jxr に置く。使用許諾は次のとおり。

 ---- ${JSQUASH_JXL.name} ${JSQUASH_JXL.version} (LICENSE。Squoosh の部品と同じ Apache License 2.0。Highway もこの許諾) ----

${jsquashLicense}
 ---- libjxl (LICENSE) ----

${bsd3('the JPEG XL Project Authors.')}
 ---- skcms (LICENSE) ----

${bsd3('2018 Google Inc.')}
 ---- ${JXRLIB_WASM.name} ${JXRLIB_WASM.version} / jxrlib 1.1 (LICENSES/jxrlib-LICENSE) ----

${jxrLicense}
     ================================================================================================= -->
`);
console.log('src/html/23-jxl-jxr-note.html を書きました');
