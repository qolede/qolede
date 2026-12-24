// 【追加 0.1128】IfcOpenShell 0.9.0 (@ifcopenshell/wasm。LGPL-3.0-or-later) の部品を src/vendor/ios に Brotli + base64 (【変更 0.9712】0.9711 までは gzip) で置き、
// 使用許諾の注釈 (src/html/23-ifcopenshell-note.html) を作る。web-ifc で形が取れなかった IFC の物だけを取り直す予備に使う
// (src/app/formats/ifc/ifc-reserve.ts → src/ios/worker.ts)。
//   node tools/ios-pack.mjs     (node_modules/@ifcopenshell/wasm から作る。package.json で版を固定している)
// 同梱するのは、本体 (ifcopenshell_wasm.mjs と .wasm)、口 (ifcopenshell_api.mjs)、差し込みの部品のうち版ごとの schema 3 つ・
// 形への写し方 3 つ・形の計算の manifold の 7 つ。厳密な形の計算 (opencascade、gzip で 4.9 MB) と、書き出し・木の部品は入れない。
// どれも書き換えずに置く。new Function を使う所 2 つは、読み込むときに lib-patches の IOS_NO_EVAL で置き換える (iosGlueSource)。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { root, srcDir } from './assemble.mjs';
import { IFCOPENSHELL, iosGlueSource } from '../src/common/lib-patches.mjs';
import { encodePack } from './pack-codec.mjs';   // 【追加 0.9712】

const pkg = path.join(root, 'node_modules', ...IFCOPENSHELL.name.split('/'));
const ver = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8')).version;
if (ver !== IFCOPENSHELL.version) throw new Error(IFCOPENSHELL.name + ' の版が台帳と違います: ' + ver + ' と ' + IFCOPENSHELL.version);
const W = path.join(pkg, 'wasm');
const glue = fs.readFileSync(path.join(W, 'ifcopenshell_wasm.mjs'));
iosGlueSource(glue.toString('utf8'));   // 置き換え先が 1 つずつあるか (無ければ例外で止まる)
// 差し込みの部品の名前 → ファイル名 (置き場は ios.<名前>.br.b64.txt。src/app/formats/ifc/ifc-reserve.ts が読む)
export const IOS_PLUGINS = {
  'schema-ifc2x3': 'ifcopenshell_parse_schema_ifc2x3.wasm', 'schema-ifc4': 'ifcopenshell_parse_schema_ifc4.wasm', 'schema-ifc4x3_add2': 'ifcopenshell_parse_schema_ifc4x3_add2.wasm',
  'mapping-ifc2x3': 'ifcopenshell_geometry_mapping_ifc2x3.wasm', 'mapping-ifc4': 'ifcopenshell_geometry_mapping_ifc4.wasm', 'mapping-ifc4x3_add2': 'ifcopenshell_geometry_mapping_ifc4x3_add2.wasm',
  'kernel-manifold': 'ifcopenshell_geometry_kernel_manifold.wasm',
};
const out = path.join(srcDir, 'vendor', 'ios');
fs.mkdirSync(out, { recursive: true });
const shas = [];
// Brotli + base64 にして src/vendor/ios に置き、注釈に書く大きさとハッシュを覚える
const pack = (name, buf, shown) => {
  const packed = encodePack(buf);   // 【変更 0.9712】gzip から Brotli に (tools/pack-codec.mjs)
  fs.writeFileSync(path.join(out, name), packed);
  shas.push(`${shown} (${buf.length.toLocaleString()} バイト、SHA-256 ${crypto.createHash('sha256').update(buf).digest('hex')})`);
  console.log(name + ': ' + buf.length.toLocaleString() + ' → ' + (packed.startsWith('UURCU') ? 'Brotli' : 'gzip') + ' + base64 ' + packed.length.toLocaleString() + ' バイト');
};
pack('ios.glue.br.b64.txt', glue, 'wasm/ifcopenshell_wasm.mjs');
pack('ios.api.br.b64.txt', fs.readFileSync(path.join(W, 'ifcopenshell_api.mjs')), 'wasm/ifcopenshell_api.mjs');
pack('ios.wasm.br.b64.txt', fs.readFileSync(path.join(W, 'ifcopenshell_wasm.wasm')), 'wasm/ifcopenshell_wasm.wasm');
for (const [k, f] of Object.entries(IOS_PLUGINS)) pack('ios.' + k + '.br.b64.txt', fs.readFileSync(path.join(W, 'plugins', f)), 'wasm/plugins/' + f);

// 注釈 (<!-- -->) の中に入れるので、注釈を閉じる・開く並びを崩す
const safe = (s) => s.replaceAll('\r\n', '\n').replaceAll('-->', '-- >').replaceAll('<!--', '< !--');
const lic = (f) => safe(fs.readFileSync(path.join(root, 'tools', 'licenses', f), 'utf8'));   // 使用許諾の文
fs.writeFileSync(path.join(srcDir, 'html', '23-ifcopenshell-note.html'), `    <!-- =================================================================================================
     【追加 0.1128】IFC の形の予備の取り出し: IfcOpenShell ${IFCOPENSHELL.version} (npm の ${IFCOPENSHELL.name} ${IFCOPENSHELL.version}、LGPL-3.0-or-later。
     https://github.com/IfcOpenShell/IfcOpenShell の src/ts/ifcopenshell-wasm、コミット ae1200db8d22395b3c4a20ebd16030746fc35ce9)。
     IfcOpenShell (C++) を Emscripten で WebAssembly にしたもの。web-ifc で形が取れなかった物だけを、IFC を開いた後に Worker で取り直す
     (src/app/formats/ifc/ifc-reserve.ts → src/ios/worker.ts)。起動時には読まない。作り方は tools/ios-pack.mjs。
     同梱した部品 (どれも書き換えずに Brotli + base64 にして src/vendor/ios に置く):
       ${shas.join('\n       ')}
     接続部 (ifcopenshell_wasm.mjs) の embind が new Function で関数を組み立てる所 2 つだけは、読み込むときに同じ動きの関数に置き換える
     (src/common/lib-patches.mjs の IOS_NO_EVAL。Qolédé の CSP が文字からのコードの生成を許さないため)。
     この部品を、同じ版のソースから作り直したものや別の版と差し替えて使うこともできる (src/vendor/ios のファイルを差し替える)。
     中に含まれるもの: Manifold (Apache-2.0、https://github.com/elalish/manifold。形の計算の manifold の部品)、Eigen (MPL-2.0)、Boost (BSL-1.0)。
     LGPL-3.0 は GPL-3.0 (Qolédé 本体の使用許諾。全文はソースの LICENSE) に足す条件として書かれている。使用許諾は次のとおり。

 ---- IfcOpenShell: GNU LESSER GENERAL PUBLIC LICENSE Version 3 (COPYING.LESSER) ----

${lic('ifcopenshell-COPYING.LESSER')}

 ---- Manifold (LICENSE) ----

${lic('manifold-LICENSE')}

 ---- Boost Software License 1.0 ----

Boost Software License - Version 1.0 - August 17th, 2003

Permission is hereby granted, free of charge, to any person or organization
obtaining a copy of the software and accompanying documentation covered by
this license (the "Software") to use, reproduce, display, distribute,
execute, and transmit the Software, and to prepare derivative works of the
Software, and to permit third-parties to whom the Software is furnished to
do so, all subject to the following:

The copyright notices in the Software and this entire statement, including
the above license grant, this restriction and the following disclaimer,
must be included in all copies of the Software, in whole or in part, and
all derivative works of the Software, unless such copies or derivative
works are solely in the form of machine-executable object code generated by
a source language processor.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE, TITLE AND NON-INFRINGEMENT. IN NO EVENT
SHALL THE COPYRIGHT HOLDERS OR ANYONE DISTRIBUTING THE SOFTWARE BE LIABLE
FOR ANY DAMAGES OR OTHER LIABILITY, WHETHER IN CONTRACT, TORT OR OTHERWISE,
ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
DEALINGS IN THE SOFTWARE.

 ---- Eigen: Mozilla Public License 2.0 (全文は web-ifc の注釈 23-webifc-note.html に載せている。【変更 0.10772】0.10771 までは mediabunny の注釈) ----
     ================================================================================================= -->
`);
