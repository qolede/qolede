// 【追加 0.8511】PowerPoint 97-2003 (.ppt) の 2 番目の予備の読み取り @web-ppt/core を、1 つの ES モジュールにまとめて
// src/vendor/webppt に Brotli + base64 (【変更 0.9712】0.9711 までは gzip) で置き、使用許諾の注釈を作る。
//   node tools/webppt-pack.mjs     (node_modules の @web-ppt/core から作る。package.json で版を固定している)
// 入れるのは読み取り (parse)・スライドを 1 枚の SVG にする描き出し (slideToSvgFile)・WMF/EMF の描き手の差し込み口
// (setMetafileDecoder) だけ。画面への取り付け (@web-ppt/viewer-core)・編集・Worker は入れない。部品が使う fflate (MIT) も一緒に入る。
// 中身は書き換えない (Vite で 1 つにまとめるだけ。縮めない)。版が台帳 (src/common/lib-patches.mjs) と違えば、何も書かずに止まる。
// 部品の呼び方は src/app/formats/office/ppt-fallback.ts。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'vite';
import { root, srcDir } from './assemble.mjs';
import { WEBPPT } from '../src/common/lib-patches.mjs';
import { encodePack } from './pack-codec.mjs';   // 【追加 0.9712】

const pkg = path.join(root, 'node_modules', '@web-ppt', 'core');
const meta = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8'));
if (meta.version !== WEBPPT.version) throw new Error(WEBPPT.name + ' の版が台帳と違います: ' + meta.version + ' と ' + WEBPPT.version);
if (meta.license !== 'MIT') throw new Error(WEBPPT.name + ' の使用許諾が MIT ではありません: ' + meta.license);
const fflateDir = path.join(root, 'node_modules', 'fflate');
const fflate = JSON.parse(fs.readFileSync(path.join(fflateDir, 'package.json'), 'utf8'));
if (fflate.license !== 'MIT') throw new Error('fflate の使用許諾が MIT ではありません: ' + fflate.license);
const text = (p) => fs.readFileSync(p, 'utf8').replaceAll('\r\n', '\n');

const tmp = fs.mkdtempSync(path.join(root, 'node_modules', '.webppt-'));   // node_modules から部品を探せる所に入口を置く
const entry = path.join(tmp, 'entry.mjs');
fs.writeFileSync(entry, "export { parse, slideToSvgFile, setMetafileDecoder } from '@web-ppt/core';\n");
const res = await build({
  configFile: false, root, logLevel: 'warn',
  resolve: { alias: {} },
  build: { write: false, minify: false, lib: { entry, formats: ['es'], fileName: 'webppt' }, rollupOptions: { output: { codeSplitting: false } } },
});
fs.rmSync(tmp, { recursive: true, force: true });
const outs = (Array.isArray(res) ? res : [res]).flatMap(r => r.output).filter(o => o.type === 'chunk');
if (outs.length !== 1) throw new Error('1 つのモジュールにまとまりませんでした: ' + outs.map(o => o.fileName).join(', '));
const js = outs[0].code;
for (const n of ['parse', 'slideToSvgFile', 'setMetafileDecoder']) if (!new RegExp('\\b' + n + '\\b').test(js.slice(js.lastIndexOf('export')))) throw new Error('export に ' + n + ' がありません');
if (/\beval\(|new Function\(/.test(js)) throw new Error('文字からコードを作る所があります (CSP に unsafe-eval は無い)');
if (/\bimport\(|^\s*import\s/m.test(js)) throw new Error('ほかのモジュールを読む所があります (data: URL から読むので使えない)');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const bytes = Buffer.from(js);
const out = path.join(srcDir, 'vendor', 'webppt');
fs.mkdirSync(out, { recursive: true });
const packed = encodePack(bytes);   // 【変更 0.9712】gzip から Brotli に (tools/pack-codec.mjs)
fs.writeFileSync(path.join(out, 'webppt.mjs.br.b64.txt'), packed);
console.log('webppt/webppt.mjs.br.b64.txt: ' + bytes.length.toLocaleString() + ' → Brotli + base64 ' + packed.length.toLocaleString() + ' バイト');

// 注釈 (<!-- -->) の中に入れるので、注釈を閉じる・開く並びを崩す
const safe = (s) => s.replaceAll('-->', '-- >').replaceAll('<!--', '< !--');
fs.writeFileSync(path.join(srcDir, 'html', '23-webppt-note.html'), `    <!-- =================================================================================================
     【追加 0.8511】PowerPoint 97-2003 (.ppt) の 2 番目の予備の読み取り ${WEBPPT.name} ${WEBPPT.version} (MIT。Copyright (c) 2026 unStone。
     npm の https://www.npmjs.com/package/@web-ppt/core 、ソース https://github.com/unStone/web-ppt)。
     表示用ライブラリ (@silurus/ooxml-legacy-office) と 1 番目の予備 (@file-viewer/ppt) の両方が開けなかった .ppt・.pps・.pot を、
     これで読んでスライドを 1 枚ずつ SVG に描く (src/app/formats/office/ppt-fallback.ts)。その .ppt を開いたときに初めて展開する。
     入れているのは読み取り (parse)・描き出し (slideToSvgFile)・WMF/EMF の描き手の差し込み口 (setMetafileDecoder) を Vite で 1 つに
     まとめたもの (${bytes.length.toLocaleString()} バイト、SHA-256 ${sha(bytes)}、中身は書き換えていない)。作り方は tools/webppt-pack.mjs。
     部品が使う fflate ${fflate.version} (MIT。https://github.com/101arrowz/fflate) も一緒に入っている。画面への取り付け・編集・Worker は入れていない。
     使用許諾は次のとおり。

 ---- ${WEBPPT.name} ${WEBPPT.version} / LICENSE ----

${safe(text(path.join(pkg, 'LICENSE')))}
 ---- fflate ${fflate.version} / LICENSE ----

${safe(text(path.join(fflateDir, 'LICENSE')))}
     ================================================================================================= -->
`);
console.log('src/html/23-webppt-note.html を書きました');
