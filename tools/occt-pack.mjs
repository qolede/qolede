// 【追加 0.756】occt-import-js (STEP・IGES・BREP の読み取り。OCCT を WebAssembly にしたもの) の wasm と接続の JS を、
// src/vendor/occt に置き (【変更 0.9712】wasm は Brotli + base64、Worker の中で広げる接続部は gzip + base64)、使用許諾の注釈 (src/html/23-occt-note.html) を作る。
//   node tools/occt-pack.mjs     (node_modules/@sunbox/occt-import-js から作る。package.json で版を固定している)
// wasm は書き換えない。公式の Worker (occt-import-js-worker.js) は使わない
// (importScripts と相対パスで wasm を探すので、Blob の Worker から動かない。代わりに src/occt/worker.ts)。
// 【変更 0.1127】OCCT 8.0 を使うフォーク @sunbox/occt-import-js 0.0.29 (LGPL-2.1。https://github.com/SunboX/occt-import-js) に替えた。
//   0.0.28 から接続部が ES モジュール (末尾の export default、wasm の場所を import.meta.url から作る) になったので、
//   import.meta.url (2 か所) を (self.location?self.location.href:"") (Node の試験では location が無い) に、末尾の export default を消して、今までどおりクラシックの本文にする。wasm の場所の式 new URL(…) は名前だけにする (blob: の Worker では投げる)。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { root, srcDir } from './assemble.mjs';
import { OCCT } from '../src/common/lib-patches.mjs';
import { encodePack, encodeGzipPack } from './pack-codec.mjs';   // 【追加 0.9712】

const pkg = path.join(root, 'node_modules', ...OCCT.name.split('/'));
const ver = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8')).version;
if (ver !== OCCT.version) throw new Error(OCCT.name + ' の版が台帳と違います: ' + ver + ' と ' + OCCT.version);
const esm = fs.readFileSync(path.join(pkg, 'dist', 'occt-import-js.js'), 'utf8').replaceAll('\r\n', '\n');
if ((esm.match(/import\.meta\.url/g) || []).length !== 2) throw new Error('import.meta.url の数が想定 (2 か所) と違います');
if (!/\nexport default occtimportjs;\s*$/.test(esm)) throw new Error('末尾の export default occtimportjs が見つかりません');
// wasm は wasmBinary で渡すので場所は使わない。new URL(…, blob:…) は投げるので名前だけにする
const WASM_URL = 'new URL("occt-import-js.wasm",import.meta.url).href';
if (esm.split(WASM_URL).length !== 2) throw new Error('wasm の場所を作る式が見つかりません');
const glue = esm.replace(WASM_URL, '"occt-import-js.wasm"').replaceAll('import.meta.url', '(self.location?self.location.href:"")').replace(/\nexport default occtimportjs;\s*$/, '\n');
if (!/^var occtimportjs = /m.test(glue)) throw new Error('occt-import-js.js に occtimportjs が見つかりません');
const wasm = fs.readFileSync(path.join(pkg, 'dist', 'occt-import-js.wasm'));
const out = path.join(srcDir, 'vendor', 'occt');
fs.mkdirSync(out, { recursive: true });
// 縮めて base64 にして src/vendor/occt に置く (名前が .br.b64.txt なら Brotli、.gz.b64.txt なら gzip)
const pack = (name, buf) => {
  const packed = name.endsWith('.br.b64.txt') ? encodePack(buf) : encodeGzipPack(buf);   // 【変更 0.9712】本体の画面で広げる wasm は Brotli、Worker の中で広げる接続部は gzip のまま (tools/pack-codec.mjs)
  fs.writeFileSync(path.join(out, name), packed);
  console.log(name + ': ' + buf.length.toLocaleString() + ' → ' + (packed.startsWith('UURCU') ? 'Brotli' : 'gzip') + ' + base64 ' + packed.length.toLocaleString() + ' バイト');
};
pack('occt-import-js.glue.gz.b64.txt', Buffer.from(glue));
pack('occt-import-js.wasm.br.b64.txt', wasm);

// 注釈 (<!-- -->) の中に入れるので、注釈を閉じる・開く並びを崩す
const safe = (s) => s.replaceAll('\r\n', '\n').replaceAll('-->', '-- >').replaceAll('<!--', '< !--');
const lic1 = safe(fs.readFileSync(path.join(pkg, 'dist', 'license.occt.txt'), 'utf8'));
const lic2 = safe(fs.readFileSync(path.join(pkg, 'dist', 'license.occt-import-js.txt'), 'utf8'));
const lic3 = safe(fs.readFileSync(path.join(pkg, 'dist', 'OCCT_LGPL_EXCEPTION.txt'), 'utf8'));
const sha = crypto.createHash('sha256').update(wasm).digest('hex');
fs.writeFileSync(path.join(srcDir, 'html', '23-occt-note.html'), `    <!-- =================================================================================================
     【追加 0.756】STEP (ISO 10303-21)・IGES・BREP の形状を三角形にする ${OCCT.name} ${OCCT.version} (LGPL-2.1。Viktor Kovacs の occt-import-js を
     SunboX が OCCT 8.0 に上げたフォーク。https://github.com/SunboX/occt-import-js、npm の ${OCCT.name} ${OCCT.version}。【変更 0.1127】0.1126 までは本家 0.0.23)。
     中身は Open CASCADE Technology 8.0 (OCCT。LGPL-2.1 と Open CASCADE の例外。https://github.com/Open-Cascade-SAS/OCCT) の読み取りを Emscripten で WebAssembly にしたもの。
     接続部は ES モジュールなので、import.meta.url (2 か所) を self.location.href (無ければ空) に替え、末尾の export default を消してクラシックの本文にしている。
     WASM (occt-import-js.wasm、${wasm.length.toLocaleString()} バイト、SHA-256 ${sha}) と接続部 (dist/occt-import-js.js) を、
     (wasm は書き換えず、接続部は上のとおり読み込み方だけ直して) 縮めて base64 にして (wasm は Brotli、接続部は gzip) src/vendor/occt に置き、STEP などを開いたとき (src/app/formats/step/step-read.ts → src/occt/worker.ts) に初めて展開する。起動時には読まない。作り方は tools/occt-pack.mjs。
     ソースは上の 2 つの所から入手できる。この 2 つの部品を、同じ版をもとに作り直したものと差し替えて使うこともできる (src/vendor/occt の 2 つのファイル)。使用許諾は次のとおり。

 ---- Open CASCADE Technology (dist/license.occt.txt) ----

${lic1}

 ---- ${OCCT.name} ${OCCT.version} (dist/license.occt-import-js.txt) ----

${lic2}

 ---- Open CASCADE の LGPL の例外 (dist/OCCT_LGPL_EXCEPTION.txt) ----

${lic3}
     ================================================================================================= -->
`);
