// 【追加 0.1082】PowerPoint 97-2003 (.ppt) の予備の読み取り @file-viewer/ppt を、src/vendor/pptjs に Brotli + base64 (【変更 0.9712】0.9711 までは gzip) で置き、使用許諾の注釈を作る。
//   node tools/pptjs-pack.mjs     (node_modules の @file-viewer/ppt から作る。package.json で版を固定している)
// 入れるのは ES モジュールの dist/pptjs.mjs だけ (読み取りと SVG への描き出し。Worker 用・旧版の WASM は入れない)。書き換えない。
// 部品の呼び方は src/app/formats/office/ppt-fallback.ts。版が台帳 (src/common/lib-patches.mjs) と違えば、何も書かずに止まる。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { root, srcDir } from './assemble.mjs';
import { PPTJS } from '../src/common/lib-patches.mjs';
import { encodePack } from './pack-codec.mjs';   // 【追加 0.9712】

const pkg = path.join(root, 'node_modules', '@file-viewer', 'ppt');
const meta = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8'));
if (meta.version !== PPTJS.version) throw new Error(PPTJS.name + ' の版が台帳と違います: ' + meta.version + ' と ' + PPTJS.version);
if (meta.license !== 'Apache-2.0') throw new Error(PPTJS.name + ' の使用許諾が Apache-2.0 ではありません: ' + meta.license);
const text = (p) => fs.readFileSync(p, 'utf8').replaceAll('\r\n', '\n');
const js = text(path.join(pkg, 'dist', 'pptjs.mjs'));
// 使う 2 つの関数があるか、文字からコードを作る所が無いかを確かめる
if (!/export const parsePpt=/.test(js) || !/export const renderSlide=/.test(js)) throw new Error('pptjs.mjs に parsePpt・renderSlide の export がありません');
if (/\beval\(|new Function\(/.test(js)) throw new Error('pptjs.mjs に文字からコードを作る所があります (CSP に unsafe-eval は無い)');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const bytes = Buffer.from(js);
const out = path.join(srcDir, 'vendor', 'pptjs');
fs.mkdirSync(out, { recursive: true });
const packed = encodePack(bytes);   // 【変更 0.9712】gzip から Brotli に (tools/pack-codec.mjs)
fs.writeFileSync(path.join(out, 'pptjs.mjs.br.b64.txt'), packed);
console.log('pptjs/pptjs.mjs.br.b64.txt: ' + bytes.length.toLocaleString() + ' → Brotli + base64 ' + packed.length.toLocaleString() + ' バイト');

// 注釈 (<!-- -->) の中に入れるので、注釈を閉じる・開く並びを崩す
const safe = (s) => s.replaceAll('-->', '-- >').replaceAll('<!--', '< !--');
const license = safe(text(path.join(pkg, 'LICENSE')));
const notice = safe(text(path.join(pkg, 'NOTICE.md')));
// HTML の注釈 (版・出どころ・使用許諾と告知) を書く
fs.writeFileSync(path.join(srcDir, 'html', '23-pptjs-note.html'), `    <!-- =================================================================================================
     【追加 0.1082】PowerPoint 97-2003 (.ppt) の予備の読み取り ${PPTJS.name} ${PPTJS.version} (Apache-2.0。Copyright 2026 Flyfish。
     npm の https://www.npmjs.com/package/@file-viewer/ppt 、配布用の公開リポジトリ https://github.com/flyfish-dev/pptjs)。
     表示用ライブラリ (@silurus/ooxml-legacy-office) が開けなかった .ppt・.pps・.pot を、これで読んで SVG に描く
     (src/app/formats/office/ppt-fallback.ts)。その .ppt を開いたときに初めて展開する。起動時には読まない。
     入れているのは dist/pptjs.mjs (${bytes.length.toLocaleString()} バイト、SHA-256 ${sha(bytes)}) だけで、書き換えずに Brotli + base64 にして
     src/vendor/pptjs に置く。作り方は tools/pptjs-pack.mjs。npm で配られているのはコンパイル済みの JavaScript (読める形) で、
     この部分の元の TypeScript は作者 (Flyfish) が公開していない。この部品を、同じ包みの別の版と差し替えて使うこともできる。
     0.3 系 (WASM 版。透かしが必須の以前の許諾) は使っていない。使用許諾と告知は次のとおり。

 ---- ${PPTJS.name} ${PPTJS.version} / LICENSE ----

${license}
 ---- ${PPTJS.name} ${PPTJS.version} / NOTICE.md ----

${notice}
     ================================================================================================= -->
`);
console.log('src/html/23-pptjs-note.html を書きました');
