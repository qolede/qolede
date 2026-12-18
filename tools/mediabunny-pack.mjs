// 【追加 0.3362】動画の詰め替え・作り直し (src/app/formats/media/ts-remux.ts・avi.ts・mpeg1.ts) に使う mediabunny を、
// src/vendor/mediabunny に Brotli + base64 (【変更 0.9472】0.9471 までは gzip) で置く。
//   node tools/mediabunny-pack.mjs     (node_modules の mediabunny から作る。package.json で版を固定している)
// 0.3361 までは Vite が本体のスクリプトに束ねていて (約 1.45 MB)、起動のたびに解析していた。使うのは AVCHD・AVI・MPEG-1 の
// 動画を開いたときだけなので、npm の包みにある束ねた版 (dist/bundles/mediabunny.min.mjs) を書き換えずに置き、
// 開いたときに展開して読む (src/app/formats/media/mediabunny.ts)。版が package.json と違えば、何も書かずに止まる。
import fs from 'node:fs';
import path from 'node:path';
import { root, srcDir } from './assemble.mjs';
import { encodePack } from './pack-codec.mjs';   // 【追加 0.9472】

const pkg = path.join(root, 'node_modules', 'mediabunny');
const ver = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8')).version;
const want = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).dependencies?.mediabunny;
if (ver !== want) throw new Error('mediabunny の版が package.json と違います: ' + ver + ' と ' + want);
const code = fs.readFileSync(path.join(pkg, 'dist', 'bundles', 'mediabunny.min.mjs'), 'utf8').replaceAll('\r\n', '\n');
if (/new Function|\beval\(/.test(code)) throw new Error('mediabunny が eval・new Function を使っています (CSP で動かない)');
if (/(?:^|[;}])import[\s{*"]/.test(code)) throw new Error('mediabunny がほかのモジュールを import しています (1 つで動く形を想定)');
const out = path.join(srcDir, 'vendor', 'mediabunny');
fs.mkdirSync(out, { recursive: true });
const packed = encodePack(Buffer.from(code));   // 【変更 0.9472】gzip から Brotli に (tools/pack-codec.mjs)
fs.writeFileSync(path.join(out, 'mediabunny.mjs.br.b64.txt'), packed);
console.log('mediabunny/mediabunny.mjs.br.b64.txt: ' + code.length.toLocaleString() + ' → Brotli + base64 ' + packed.length.toLocaleString() + ' バイト (版 ' + ver + ')');
