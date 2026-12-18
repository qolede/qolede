// 【追加 0.590】web-ifc の wasm と接続の JS を、src/vendor/webifc に Brotli + base64 (【変更 0.9472】0.9471 までは gzip) で置き、使用許諾の注釈を作る。
//   node tools/webifc-pack.mjs     (node_modules/web-ifc から作る。package.json で版を固定している)
// web-ifc-api.js (5.9 MB) の大半は全スキーマの定数 (約 5.6 MB) で、形状を取り出すだけなら要らない。
// esbuild が束ねた中から単一スレッド用の接続部 (dist/web-ifc.js、約 200 KB) だけを、書き換えずに切り出す。
// 部品の呼び方は src/app/formats/ifc/ifc-geom.ts。切り出す印が見つからなければ、何も書かずに止まる。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { root, srcDir } from './assemble.mjs';
import { WEBIFC } from '../src/common/lib-patches.mjs';
import { encodePack } from './pack-codec.mjs';   // 【追加 0.9472】

const pkg = path.join(root, 'node_modules', 'web-ifc');
const ver = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8')).version;
if (ver !== WEBIFC.version) throw new Error('web-ifc の版が台帳と違います: ' + ver + ' と ' + WEBIFC.version);
const api = fs.readFileSync(path.join(pkg, 'web-ifc-api.js'), 'utf8').replaceAll('\r\n', '\n');
const mark = api.indexOf('// dist/web-ifc.js\n');
const from = api.indexOf('var WebIFCWasm2 = (() => {', mark);
const end = api.indexOf('})();\n    if (typeof exports === "object"', from);
if (mark < 0 || from < 0 || end < 0) throw new Error('web-ifc-api.js に単一スレッド用の接続部が見つかりません');
const glue = api.slice(from, end + '})();'.length) + '\n';
// 【追加 0.1112】予備の形の計算部品 geokernel (dist/geokernel/geokernel.js、web-ifc 0.0.79 から)。web-ifc は引き算・足し算の
// 結果に開いた縁が残ったときだけ、globalThis.__morphBool に置いた関数でやり直し、縁の少ない方を採る。IfcAPI.Init が置く関数と同じものを
// ifc-geom.ts が置く。esbuild の包み (require_geokernel) の中の、root.geokernel を置く即時関数を書き換えずに切り出す
const gkMark = api.indexOf('// dist/geokernel/geokernel.js\n');
const gkFrom = api.indexOf('(function(root) {', gkMark);
const gkTail = '})(typeof globalThis !== "undefined" ? globalThis : self);';
const gkEnd = api.indexOf(gkTail, gkFrom);
if (gkMark < 0 || gkFrom < 0 || gkEnd < 0 || gkEnd > api.indexOf('// dist/web-ifc-mt.js', gkMark)) throw new Error('web-ifc-api.js に geokernel が見つかりません');
const geokernel = api.slice(gkFrom, gkEnd + gkTail.length) + '\n';
const wasm = fs.readFileSync(path.join(pkg, 'web-ifc.wasm'));
const out = path.join(srcDir, 'vendor', 'webifc');
fs.mkdirSync(out, { recursive: true });
// Brotli + base64 にして src/vendor/webifc に置く
const pack = (name, buf) => {
  const packed = encodePack(buf);   // 【変更 0.9472】gzip から Brotli に (tools/pack-codec.mjs)
  fs.writeFileSync(path.join(out, name), packed);
  console.log(name + ': ' + buf.length.toLocaleString() + ' → ' + (packed.startsWith('UURCU') ? 'Brotli' : 'gzip') + ' + base64 ' + packed.length.toLocaleString() + ' バイト');
};
pack('web-ifc.glue.br.b64.txt', Buffer.from(glue));
pack('web-ifc.wasm.br.b64.txt', wasm);
pack('web-ifc.geokernel.br.b64.txt', Buffer.from(geokernel));

const license = fs.readFileSync(path.join(pkg, 'LICENSE.md'), 'utf8').replaceAll('\r\n', '\n').replaceAll('-->', '-- >').replaceAll('<!--', '< !--');
const sha = crypto.createHash('sha256').update(wasm).digest('hex');
fs.writeFileSync(path.join(srcDir, 'html', '23-webifc-note.html'), `    <!-- =================================================================================================
     【追加 0.590】IFC の形状を三角形にする ${WEBIFC.name} ${WEBIFC.version} (MPL-2.0。That Open Company。https://github.com/ThatOpen/engine_web-ifc のタグ ${WEBIFC.version.replace(/^0\.0\./, '0.')}、npm の web-ifc ${WEBIFC.version})。
     Emscripten で作った WASM (web-ifc.wasm、${wasm.length.toLocaleString()} バイト、SHA-256 ${sha}) と、web-ifc-api.js の中の単一スレッド用の接続部 (dist/web-ifc.js の部分) と、
     予備の形の計算部品 geokernel (dist/geokernel/geokernel.js の部分。0.1112 から) を、
     書き換えずに Brotli + base64 にして src/vendor/webifc に置き、IFC の形状を読むとき (src/app/formats/ifc/ifc-geom.ts) に初めて展開する。起動時には読まない。作り方は tools/webifc-pack.mjs。
     全スキーマの定数と複数スレッド用の部品は含めない。これらのソースは上のタグから入手できる。使用許諾は次のとおり (Mozilla Public License 2.0)。

 ---- ${WEBIFC.name} ${WEBIFC.version} (LICENSE.md) ----

${license}
     ================================================================================================= -->
`);
