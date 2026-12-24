// 【追加 0.1085】Word 97-2003 (.doc) の 3 番目の予備の読み取り @file-viewer/doc を、1 つの ES モジュールにまとめて
// src/vendor/docjs に Brotli + base64 (【変更 0.9712】0.9711 までは gzip) で置き、使用許諾の注釈を作る。
//   node tools/docjs-pack.mjs     (node_modules の @file-viewer/doc から作る。package.json で版を固定している)
// 入れるのは読み取り (parseMsDoc) と HTML への描き出し (renderMsDoc・defaultMsDocCss) だけ。画面への取り付け (viewer.js) と
// それが使う DOMPurify・Worker は入れない (描いた HTML は、スクリプトの動かない iframe で見せる。src/app/formats/office/doc-fallback.ts)。
// 中身は書き換えない (Vite でまとめるだけ。縮めない)。版が台帳 (src/common/lib-patches.mjs) と違えば、何も書かずに止まる。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'vite';
import { root, srcDir } from './assemble.mjs';
import { DOCJS } from '../src/common/lib-patches.mjs';
import { encodePack } from './pack-codec.mjs';   // 【追加 0.9712】

const pkg = path.join(root, 'node_modules', '@file-viewer', 'doc');
const meta = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8'));
if (meta.version !== DOCJS.version) throw new Error(DOCJS.name + ' の版が台帳と違います: ' + meta.version + ' と ' + DOCJS.version);
if (meta.license !== 'MIT') throw new Error(DOCJS.name + ' の使用許諾が MIT ではありません: ' + meta.license);
const text = (p) => fs.readFileSync(p, 'utf8').replaceAll('\r\n', '\n');   // ファイルの文字 (改行は LF にそろえる)

const tmp = fs.mkdtempSync(path.join(root, 'node_modules', '.docjs-'));   // node_modules から部品を探せる所に入口を置く
const entry = path.join(tmp, 'entry.mjs');
fs.writeFileSync(entry, "export { parseMsDoc, renderMsDoc, defaultMsDocCss } from '@file-viewer/doc';\n");
const res = await build({
  configFile: false, root, logLevel: 'warn',
  resolve: { alias: {} },
  build: { write: false, minify: false, lib: { entry, formats: ['es'], fileName: 'docjs' },
    // 【追加 0.12041】3.4.3 からリンク先の確かめ (sanitize.js) が DOMPurify を読み込む。使う所は無いが、DOMPurify は読み込んだだけで
    // 動くので丸ごと残る。副作用が無いものとして扱い、使わない分を落とす (下の確かめで、残っていれば止まる)。
    rollupOptions: { treeshake: { moduleSideEffects: (id) => !id.replaceAll('\\', '/').includes('/node_modules/dompurify/') } } },
});
fs.rmSync(tmp, { recursive: true, force: true });
const outs = (Array.isArray(res) ? res : [res]).flatMap(r => r.output).filter(o => o.type === 'chunk');
if (outs.length !== 1) throw new Error('1 つのモジュールにまとまりませんでした: ' + outs.map(o => o.fileName).join(', '));
const js = outs[0].code;
for (const n of ['parseMsDoc', 'renderMsDoc', 'defaultMsDocCss']) if (!new RegExp('\\b' + n + '\\b').test(js.slice(js.lastIndexOf('export')))) throw new Error('export に ' + n + ' がありません');
if (/\beval\(|new Function\(/.test(js)) throw new Error('文字からコードを作る所があります (CSP に unsafe-eval は無い)');
if (/\bimport\(|^\s*import\s/m.test(js)) throw new Error('ほかのモジュールを読む所があります (data: URL から読むので使えない)');
if (/dompurify|createDOMPurify/i.test(js)) throw new Error('DOMPurify が入っています (viewer.js は入れない)');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');   // SHA-256 (16 進)
const bytes = Buffer.from(js);
const out = path.join(srcDir, 'vendor', 'docjs');
fs.mkdirSync(out, { recursive: true });
const packed = encodePack(bytes);   // 【変更 0.9712】gzip から Brotli に (tools/pack-codec.mjs)
fs.writeFileSync(path.join(out, 'docjs.mjs.br.b64.txt'), packed);
console.log('docjs/docjs.mjs.br.b64.txt: ' + bytes.length.toLocaleString() + ' → Brotli + base64 ' + packed.length.toLocaleString() + ' バイト');

// 注釈 (<!-- -->) の中に入れるので、注釈を閉じる・開く並びを崩す
const safe = (s) => s.replaceAll('-->', '-- >').replaceAll('<!--', '< !--');
const license = safe(text(path.join(pkg, 'LICENSE')));
fs.writeFileSync(path.join(srcDir, 'html', '23-docjs-note.html'), `    <!-- =================================================================================================
     【追加 0.1085】Word 97-2003 (.doc) の 3 番目の予備の読み取り ${DOCJS.name} ${DOCJS.version} (MIT。Copyright (c) 2026 msdoc-viewer contributors。
     npm の https://www.npmjs.com/package/@file-viewer/doc 、ソース https://github.com/flyfish-dev/file-viewer)。
     表示用ライブラリ (@silurus/ooxml-legacy-office) と内蔵の読み取りの両方が開けなかった .doc を、これで読んで HTML に描き、
     スクリプトの動かない iframe で見せる (src/app/formats/office/doc-fallback.ts)。その .doc を開いたときに初めて展開する。
     入れているのは dist の読み取りと描き出し (parseMsDoc・renderMsDoc・defaultMsDocCss) を Vite で 1 つにまとめたもの
     (${bytes.length.toLocaleString()} バイト、SHA-256 ${sha(bytes)}、中身は書き換えていない)。作り方は tools/docjs-pack.mjs。
     画面への取り付け (viewer.js) と DOMPurify、Worker は入れていない。使用許諾は次のとおり。

 ---- ${DOCJS.name} ${DOCJS.version} / LICENSE ----

${license}
     ================================================================================================= -->
`);
console.log('src/html/23-docjs-note.html を書きました');
