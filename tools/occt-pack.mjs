// 【追加 0.756】occt-import-js (STEP・IGES・BREP の読み取り。OCCT を WebAssembly にしたもの) の wasm と接続の JS を、
// src/vendor/occt に gzip + base64 で置き、使用許諾の注釈 (src/html/23-occt-note.html) を作る。
//   node tools/occt-pack.mjs     (node_modules/occt-import-js から作る。package.json で版を固定している)
// 接続部 (dist/occt-import-js.js) と wasm は書き換えない。公式の Worker (occt-import-js-worker.js) は使わない
// (importScripts と相対パスで wasm を探すので、Blob の Worker から動かない。代わりに src/occt/worker.ts)。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { root, srcDir } from './assemble.mjs';
import { OCCT } from '../src/common/lib-patches.mjs';

const pkg = path.join(root, 'node_modules', 'occt-import-js');
const ver = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8')).version;
if (ver !== OCCT.version) throw new Error('occt-import-js の版が台帳と違います: ' + ver + ' と ' + OCCT.version);
const glue = fs.readFileSync(path.join(pkg, 'dist', 'occt-import-js.js'), 'utf8').replace(/\r\n/g, '\n');
if (!/^var occtimportjs = /m.test(glue)) throw new Error('occt-import-js.js に occtimportjs が見つかりません');
const wasm = fs.readFileSync(path.join(pkg, 'dist', 'occt-import-js.wasm'));
const out = path.join(srcDir, 'vendor', 'occt');
fs.mkdirSync(out, { recursive: true });
const pack = (name, buf) => {
  const gz = zlib.gzipSync(buf, { level: 9 });
  fs.writeFileSync(path.join(out, name), gz.toString('base64') + '\n');
  console.log(name + ': ' + buf.length.toLocaleString() + ' → gzip ' + gz.length.toLocaleString() + ' → base64 ' + Math.ceil(gz.length / 3 * 4).toLocaleString() + ' バイト');
};
pack('occt-import-js.glue.gz.b64.txt', Buffer.from(glue));
pack('occt-import-js.wasm.gz.b64.txt', wasm);

const safe = (s) => s.replace(/\r\n/g, '\n').replace(/-->/g, '-- >').replace(/<!--/g, '< !--');
const lic1 = safe(fs.readFileSync(path.join(pkg, 'dist', 'license.occt.txt'), 'utf8'));
const lic2 = safe(fs.readFileSync(path.join(pkg, 'dist', 'license.occt-import-js.txt'), 'utf8'));
const sha = crypto.createHash('sha256').update(wasm).digest('hex');
fs.writeFileSync(path.join(srcDir, 'html', '23-occt-note.html'), `    <!-- =================================================================================================
     【追加 0.756】STEP (ISO 10303-21)・IGES・BREP の形状を三角形にする ${OCCT.name} ${OCCT.version} (LGPL-2.1。Viktor Kovacs。https://github.com/kovacsv/occt-import-js のタグ v${OCCT.version}、npm の ${OCCT.name} ${OCCT.version})。
     中身は Open CASCADE Technology (OCCT。LGPL-2.1 と Open CASCADE の例外。https://github.com/Open-Cascade-SAS/OCCT) の読み取りを Emscripten で WebAssembly にしたもの。
     WASM (occt-import-js.wasm、${wasm.length.toLocaleString()} バイト、SHA-256 ${sha}) と接続部 (dist/occt-import-js.js) を、
     書き換えずに gzip + base64 にして src/vendor/occt に置き、STEP などを開いたとき (src/app/formats/step/step-read.ts → src/occt/worker.ts) に初めて展開する。起動時には読まない。作り方は tools/occt-pack.mjs。
     ソースは上の 2 つの所から入手できる。この 2 つの部品を、同じ版をもとに作り直したものと差し替えて使うこともできる (src/vendor/occt の 2 つのファイル)。使用許諾は次のとおり。

 ---- Open CASCADE Technology (dist/license.occt.txt) ----

${lic1}

 ---- ${OCCT.name} ${OCCT.version} (dist/license.occt-import-js.txt) ----

${lic2}
     ================================================================================================= -->
`);
