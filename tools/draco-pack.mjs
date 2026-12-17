// 【追加 0.1423】glTF の Draco 圧縮 (KHR_draco_mesh_compression) を戻す部品を、src/vendor/draco に gzip + base64 で置き、使用許諾の注釈を作る。
//   node tools/draco-pack.mjs     (node_modules の draco3dgltf から作る。package.json で版を固定している)
// 部品は Draco の glTF 向けの復号だけの版 (draco_decoder_gltf_nodejs.js・draco_decoder_gltf.wasm)。接続の JS は CommonJS の形 (Worker の中では
// DracoDecoderModule を置くだけ) なので、末尾に「export default DracoDecoderModule;」を 1 行足して ES モジュールとして読めるようにする (ほかは書き換えない)。
// Node の中でだけ require("node:fs") を使うが、Worker の中では通らない (wasm は startEmscripten が渡す)。
// 部品の呼び方は src/mesh/draco.ts。版が台帳 (src/common/lib-patches.mjs) と違えば、何も書かずに止まる。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { root, srcDir } from './assemble.mjs';
import { DRACO } from '../src/common/lib-patches.mjs';

const pkg = path.join(root, 'node_modules', 'draco3dgltf');
const ver = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8')).version;
if (ver !== DRACO.version) throw new Error(DRACO.name + ' の版が台帳と違います: ' + ver + ' と ' + DRACO.version);
const text = (p) => fs.readFileSync(p, 'utf8').replaceAll('\r\n', '\n');
const glue0 = text(path.join(pkg, 'draco_decoder_gltf_nodejs.js'));
const wasm = fs.readFileSync(path.join(pkg, 'draco_decoder_gltf.wasm'));
if (!/var DracoDecoderModule=/.test(glue0) || !/typeof exports==="object"&&typeof module==="object"\?\(module\.exports=DracoDecoderModule/.test(glue0)) throw new Error('接続の JS の形が想定と違います');
if (/<script|<!--/i.test(glue0)) throw new Error('接続の JS に HTML の読み方を変える文字があります');
if (/new Function|\beval\(/.test(glue0)) throw new Error('接続の JS が eval・new Function を使っています (CSP で動かない)');
const glue = glue0.replace(/\s*$/, '\n') + 'export default DracoDecoderModule;\n';
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

// gzip + base64 にして src/vendor/draco に置く
const pack = (name, buf) => {
  const out = path.join(srcDir, 'vendor', 'draco');
  fs.mkdirSync(out, { recursive: true });
  const gz = zlib.gzipSync(buf, { level: 9 });
  fs.writeFileSync(path.join(out, name), gz.toString('base64') + '\n');
  console.log('draco/' + name + ': ' + buf.length.toLocaleString() + ' → gzip ' + gz.length.toLocaleString() + ' バイト');
};
pack('draco.glue.gz.b64.txt', Buffer.from(glue));
pack('draco.wasm.gz.b64.txt', wasm);

// 注釈 (<!-- -->) の中に入れるので、注釈を閉じる・開く並びを崩す
const safe = (s) => s.replaceAll('-->', '-- >').replaceAll('<!--', '< !--').trim() + '\n';
const lic = safe(text(path.join(root, 'tools', 'licenses', 'draco-LICENSE')));
fs.writeFileSync(path.join(srcDir, 'html', '23-draco-note.html'), `    <!-- =================================================================================================
     【追加 0.1423】glTF の Draco 圧縮 (KHR_draco_mesh_compression) を戻す部品。その glTF を開いたとき (src/mesh/draco.ts、3D メッシュの Worker の中)
     に初めて展開する。起動時には読まない。作り方は tools/draco-pack.mjs。

     ・${DRACO.name} ${DRACO.version} (Apache-2.0。The Draco Authors、https://github.com/google/draco)。glTF 向けの復号だけの版
       (draco_decoder_gltf.wasm、${wasm.length.toLocaleString()} バイト、SHA-256 ${sha(wasm)}、と接続の JS の draco_decoder_gltf_nodejs.js)。
       接続の JS の末尾に export default を 1 行足しただけで、ほかは書き換えずに gzip + base64 にして src/vendor/draco に置く。
     使用許諾は次のとおり (Draco の LICENSE。末尾の文書用のファイルの許諾は Draco のリポジトリの文書のもので、この部品には入っていない)。

 ---- Draco (LICENSE) ----

${lic}
     ================================================================================================= -->
`);
console.log('src/html/23-draco-note.html を書きました');
