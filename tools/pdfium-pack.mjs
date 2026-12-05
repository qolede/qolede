// 【追加 0.1061】PDFium の埋め込み (src/vendor/packs/qd-pdfium-pack.b64) の中の Worker の「Qolédé の部分」を、
// src/pdfium/worker-glue.js から入れ替える。0.1060 までは、この部分 (PDFium に頼む仕事の一覧: open・render・meta など) は
// 埋め込みの中にしか無く、直すには埋め込みを手で開くしかなかった。
//
//   node tools/pdfium-pack.mjs            埋め込みの Qolédé の部分を src/pdfium/worker-glue.js に入れ替えて書き直す
//   node tools/pdfium-pack.mjs --check    入れ替え済みか (埋め込みの中と worker-glue.js が同じか) だけを見る。違えば 1 で終わる
//   node tools/pdfium-pack.mjs --extract  埋め込みの Qolédé の部分を worker-glue.js に書き出す (最初の 1 回と、食い違いを調べるとき)
//
// 中身: [見出しの長さ 4 バイト LE][見出し JSON {名前: {o, n}}][部品の本文をつなげたもの] を gzip → base64 (1 行)。
// 部品は pdfium-worker.js (@embedpdf/pdfium 2.15.1 の glue + Qolédé の部分)・pdfium.wasm・同梱の書体 2 つ。
// pdfium-worker.js の MARK より前 (@embedpdf/pdfium の部分) と、ほかの部品には触らない。
import fs from 'node:fs';
import zlib from 'node:zlib';

const PACK = 'src/vendor/packs/qd-pdfium-pack.b64';
const GLUE = 'src/pdfium/worker-glue.js';
const NAME = 'pdfium-worker.js';
const MARK = '\n// ================================================================================================\n// Qolédé: PDFium を動かす Worker';
const mode = process.argv[2] || '';

const u8 = zlib.gunzipSync(Buffer.from(fs.readFileSync(PACK, 'utf8').trim(), 'base64'));
const hl = u8.readUInt32LE(0);
const head = JSON.parse(u8.subarray(4, 4 + hl).toString('utf8'));
const names = Object.keys(head);
const part = (n) => u8.subarray(4 + hl + head[n].o, 4 + hl + head[n].o + head[n].n);
const script = part(NAME).toString('utf8');
const at = script.indexOf(MARK);
if (at < 0) { console.error(NAME + ' に Qolédé の部分の目印がありません'); process.exit(1); }
const before = script.slice(0, at + 1), glueNow = script.slice(at + 1);

if (mode === '--extract') { fs.writeFileSync(GLUE, glueNow); console.log(GLUE + ' に書き出した (' + glueNow.length + ' 文字)'); process.exit(0); }
const glue = fs.readFileSync(GLUE, 'utf8');
if (mode === '--check') {
  if (glue === glueNow) { console.log('埋め込みの Qolédé の部分は ' + GLUE + ' と同じ'); process.exit(0); }
  console.error('埋め込みの Qolédé の部分が ' + GLUE + ' と違う。node tools/pdfium-pack.mjs で入れ替える'); process.exit(1);
}
if (glue === glueNow) { console.log('入れ替え済み (変更なし)'); process.exit(0); }
const bodies = names.map(n => n === NAME ? Buffer.from(before + glue, 'utf8') : Buffer.from(part(n)));
const newHead = {};
let o = 0;
names.forEach((n, i) => { newHead[n] = { o, n: bodies[i].length }; o += bodies[i].length; });
const h = Buffer.from(JSON.stringify(newHead), 'utf8');
const len = Buffer.alloc(4); len.writeUInt32LE(h.length, 0);
const gz = zlib.gzipSync(Buffer.concat([len, h, ...bodies]), { level: 9 });
fs.writeFileSync(PACK, gz.toString('base64'));
console.log(PACK + ' を書き直した (' + gz.length + ' バイトの gzip)');
