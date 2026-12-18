// 【追加 0.1125】AVCHD の音 (AC-3・E-AC-3) を読む mediabunny の拡張 @mediabunny/ac3 を、src/vendor/ac3 に Brotli + base64 (【変更 0.9712】0.9711 までは gzip) で置き、使用許諾の注釈を作る。
//   node tools/ac3-pack.mjs     (node_modules の @mediabunny/ac3 から作る。package.json で版を固定している)
// 拡張は mediabunny を import する ES モジュール (中に FFmpeg の AC-3 の部分を WASM にした Worker を持つ)。開くまで展開しないように、
// Vite で束ねずに Brotli + base64 で置き、mediabunny の import の 3 か所だけを globalThis.__qdMediabunny (本体の mediabunny) からの取り出しに替える。
// 呼び方は src/app/formats/media/ts-remux.ts。版が台帳 (src/common/lib-patches.mjs) と違えば、何も書かずに止まる。
import fs from 'node:fs';
import path from 'node:path';
import { root, srcDir } from './assemble.mjs';
import { MEDIABUNNY_AC3 } from '../src/common/lib-patches.mjs';
import { encodePack } from './pack-codec.mjs';   // 【追加 0.9712】

const pkg = path.join(root, 'node_modules', '@mediabunny', 'ac3');
const ver = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8')).version;
if (ver !== MEDIABUNNY_AC3.version) throw new Error(MEDIABUNNY_AC3.name + ' の版が台帳と違います: ' + ver + ' と ' + MEDIABUNNY_AC3.version);
const text = (p) => fs.readFileSync(p, 'utf8').replaceAll('\r\n', '\n');
const src = text(path.join(pkg, 'dist', 'bundles', 'mediabunny-ac3.min.mjs'));
if (/new Function|\beval\(/.test(src)) throw new Error('拡張が eval・new Function を使っています (CSP で動かない)');
if (/<script|<!--/i.test(src)) throw new Error('拡張に HTML の読み方を変える文字があります');
let n = 0;
// mediabunny の import ({ a as b } の形も) を、本体の mediabunny からの分割代入に替える
const code = src.replace(/import\{([^}]*)\}from"mediabunny";?/g, (_, names) => {
  n++;
  return 'const{' + names.split(',').map(s => { const [a, b] = s.trim().split(/\s+as\s+/); return b ? a + ':' + b : a; }).join(',') + '}=globalThis.__qdMediabunny;';
});
if (n !== 3 || /from"mediabunny"/.test(code)) throw new Error('mediabunny の import の数が想定 (3 か所) と違います: ' + n);
const out = path.join(srcDir, 'vendor', 'ac3');
fs.mkdirSync(out, { recursive: true });
const packed = encodePack(Buffer.from(code));   // 【変更 0.9712】gzip から Brotli に (tools/pack-codec.mjs)
fs.writeFileSync(path.join(out, 'ac3.mjs.br.b64.txt'), packed);
console.log('ac3/ac3.mjs.br.b64.txt: ' + code.length.toLocaleString() + ' → Brotli + base64 ' + packed.length.toLocaleString() + ' バイト');

// 注釈 (<!-- -->) の中に入れるので、注釈を閉じる・開く並びを崩す (前後の空白も除く)
const safe = (s) => s.replaceAll('-->', '-- >').replaceAll('<!--', '< !--').trim() + '\n';
fs.writeFileSync(path.join(srcDir, 'html', '23-mediabunny-ac3-note.html'), `    <!-- =================================================================================================
     【追加 0.1125】AVCHD の .mts・.m2ts の音 (AC-3・E-AC-3、Dolby Digital) を読む mediabunny の拡張。その動画を開いたとき
     (src/app/formats/media/ts-remux.ts) に初めて展開する。起動時には読まない。作り方は tools/ac3-pack.mjs。

     ・${MEDIABUNNY_AC3.name} ${MEDIABUNNY_AC3.version} (MPL-2.0。Vanilagy と貢献者。https://github.com/Vanilagy/mediabunny の packages/ac3)。
       mediabunny の import の 3 か所を本体の mediabunny からの取り出しに替えただけで、ほかは書き換えずに Brotli + base64 にして src/vendor/ac3 に置く。
       ソースは npm の ${MEDIABUNNY_AC3.name} ${MEDIABUNNY_AC3.version} (src/ を含む) とタグ v${MEDIABUNNY_AC3.version} から入手できる。
     ・中の Worker には、FFmpeg (LGPL-2.1 以降。GPL・version 3・nonfree の部分は使っていない) の AC-3・E-AC-3 の部分を WASM にしたものが入っている。
       FFmpeg のコミット 60a2818f76dcd1fee3155b1791304af104a0fc1b (n9.1-dev-2902-g60a2818f76d) に、包みの patches/ffmpeg-ac3-encoder-audio-frame-queue.patch
       (configure の直し) を当てたもの。ソースは https://github.com/FFmpeg/FFmpeg の同じコミット。作り直す手順は包みの README.md。
       LGPL の部品なので、利用者は別に作り直した部品に差し替えてよい (この HTML の ac3 の部分を差し替える)。
     使用許諾は次のとおり。

 ---- ${MEDIABUNNY_AC3.name} (LICENSE、Mozilla Public License 2.0) ----

${safe(text(path.join(pkg, 'LICENSE')))}
 ---- FFmpeg (licenses/ffmpeg/LICENSE.md) ----

${safe(text(path.join(pkg, 'licenses', 'ffmpeg', 'LICENSE.md')))}
 ---- FFmpeg (licenses/ffmpeg/COPYING.LGPLv2.1) ----

${safe(text(path.join(pkg, 'licenses', 'ffmpeg', 'COPYING.LGPLv2.1')))}
     ================================================================================================= -->
`);
console.log('src/html/23-mediabunny-ac3-note.html を書きました');
