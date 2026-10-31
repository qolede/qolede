// @silurus/ooxml の dist から、HTML に埋め込む qd-ooxml-pack (src/vendor/packs/qd-ooxml-pack.b64) を作る。【追加 0.391】
// 0.88.0 を埋め込んだときの手順はフォルダに残っていなかったので、0.88.0 の埋め込みと npm の dist を比べて同じ変換を作り直した。
//
//   node tools/ooxml-pack.mjs <dist のフォルダ> [出力 .b64] [--legacy <@silurus/ooxml-legacy-office の dist>] [--list]
//
// 中身: [見出しの長さ 4 バイト LE][見出し JSON {名前: {t: 'js'|'wasm', o, n}}][部品の本文をつなげたもの] を gzip → base64 (1 行)。
// 展開と読み込みは src/app/06-preview.ts の OoxmlLib。変換は次のとおり (http(s) で開いたときの動きは元のまま):
//   ・モジュール同士の参照 "./名前" (import … from・import()・new URL(…, import.meta.url).href) を "@@QD:名前@@" にする。
//     OoxmlLib.url が Blob URL (wasm は data: URL) に差し替える。
//   ・Worker を Blob URL で起こす所は、file:// のときは起こさずに、元からある data: URL の道へ回す
//     (file:// のページから作った Worker は Blob URL を読めない)。
//   ・入れないもの: node.mjs (Node 向け)、assets/ (描画を Worker で行う方式の部品)。
//     参照は残るので、読もうとしたら OoxmlLib.url の「同梱していない部品」の例外になる。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const args = process.argv.slice(2);
const list = args.includes('--list');
// 【追加 0.485】doc・xls・ppt を読む別部品 (@silurus/ooxml-legacy-office) の dist。同じ埋め込みに入れる
const li = args.indexOf('--legacy');
const legacy = li >= 0 ? args[li + 1] : null;
const [dist, out = 'src/vendor/packs/qd-ooxml-pack.b64'] = args.filter((a, i) => !a.startsWith('--') && (li < 0 || (i !== li + 1)));
if (!dist) { console.error('使い方: node tools/ooxml-pack.mjs <@silurus/ooxml の dist> [出力 .b64] [--legacy <@silurus/ooxml-legacy-office の dist>] [--list]'); process.exit(1); }

const SKIP = new Set(['node.mjs']);
const where = new Map();   // 部品の名前 → フォルダ
for (const d of legacy ? [dist, legacy] : [dist]) for (const n of fs.readdirSync(d)) {
  if (!fs.statSync(path.join(d, n)).isFile() || SKIP.has(n) || !/\.(m?js|wasm)$/.test(n)) continue;
  if (where.has(n)) { console.error('部品の名前が重なっています: ' + n); process.exit(1); }
  where.set(n, d);
}
const names = [...where.keys()].sort();
const have = new Set(names);
const count = { ref: 0, url: 0, worker: 0, guard: 0 };

function convert(name, src) {
  // import … from "./x" ・ import("./x") ・ export … from "./x"
  src = src.replace(/(\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)"\.\/([^"\/]+)"/g, (m, pre, n) => { count.ref++; return pre + '"@@QD:' + n + '@@"'; });
  // 【追加 0.485】旧形式の読み手 (legacy-office) は、本体との共通部分を裸の名前で import する
  src = src.replace(/(\bfrom\s*)"@silurus\/ooxml\/internal\/companion"/g, (m, pre) => { count.ref++; return pre + '"@@QD:internal-companion.mjs@@"'; });
  // new URL("x", import.meta.url).href で指す wasm と Worker のモジュール (0.89 から)。
  // 数式の mathjax-stix2.js・assets/ の下は 0.88.0 の埋め込みと同じく元のまま
  src = src.replace(/new URL\("(?:\.\/)?([^"\/]+)", import\.meta\.url\)\.href/g, (m, n) => {
    if (!have.has(n) || !/\.wasm$|-worker\.mjs$|^legacy-[a-z]+-source-module\.mjs$/.test(n)) return m;
    count.url++;
    return '"@@QD:' + n + '@@"';
  });
  // Vite の ?worker&inline が作る「Blob URL で Worker を起こし、だめなら data: URL」の前半を file:// で飛ばす
  src = src.replace(/if \(([A-Za-z_$][\w$]*) = ([A-Za-z_$][\w$]*) && \(self\.URL \|\| self\.webkitURL\)\.createObjectURL\(\2\), !\1\) throw "";/g,
    (m, r, t) => { count.worker++; return `if (${r} = location.protocol !== "file:" && ${t} && (self.URL || self.webkitURL).createObjectURL(${t}), !${r}) throw "";`; });
  // 【追加 0.485】旧形式の読み (legacy-office) の部品 (moduleUrl・wasmUrl) は、file:// のページが作る Worker (data: URL) からは Blob URL を読めないので、
  // data: URL で渡す。ところが本体の「読み手の設定」の検査は、文字列を 8192 字まで・moduleUrl の頭を http・https・file・blob だけにしている
  // (wasm は 1 MB を超える)。この検査を持つ部品 (model-source-*・*-source-worker・legacy-source-*) だけ、上限を 4 M 字に上げて data: を足す
  if (/config string is too long|moduleUrl: new Set/.test(src)) {
    src = src.replace(/\bs = 8192, c = 32, l = 8192\b/, () => { count.guard++; return 's = 4194304, c = 32, l = 4194304'; });
    src = src.replace(/"file:",(\s*)"blob:"(\s*)\]/g, (m, a, b) => { count.guard++; return '"file:",' + a + '"blob:",' + a + '"data:"' + b + ']'; });
  }
  const left = src.match(/(\bfrom\s*|\bimport\s*\(\s*)"\.\/[^"]+"/g);
  if (left) console.warn('置き換えの残り (' + name + '): ' + [...new Set(left)].slice(0, 5).join(' '));
  return src;
}

const head = {};
const parts = [];
let o = 0;
for (const n of names) {
  const raw = fs.readFileSync(path.join(where.get(n), n));
  const isWasm = n.endsWith('.wasm');
  const body = isWasm ? raw : Buffer.from(convert(n, raw.toString('utf8')), 'utf8');
  head[n] = { t: isWasm ? 'wasm' : 'js', o, n: body.length };
  parts.push(body);
  o += body.length;
  if (list) console.log(n, isWasm ? 'wasm' : 'js', body.length);
}
// 文書の中のリンクの先を絞る所 (src/app/06-preview.ts の OoxmlLib.guardLinks が置き換える文) が、ちょうど 1 つの部品にあるか
const LINK_GUARD = 'return n === null || t.includes(n) ? e : null;';
const guarded = names.filter((n) => !n.endsWith('.wasm') && parts[names.indexOf(n)].toString('utf8').includes(LINK_GUARD));
if (guarded.length !== 1) { console.error('リンクの制限を入れる所が ' + guarded.length + ' か所あります。OoxmlLib.guardLinks を直してください。'); process.exit(1); }
// 【追加 0.515】旧形式の読みの設定の検査を緩める所が見つからないときも止める (data: URL が通らず、旧形式を読めなくなる)
if (legacy && count.guard === 0) { console.error('読み手の設定の検査を置き換える所がありません。convert を直してください。'); process.exit(1); }
const h = Buffer.from(JSON.stringify(head), 'utf8');
const len = Buffer.alloc(4);
len.writeUInt32LE(h.length, 0);
const gz = zlib.gzipSync(Buffer.concat([len, h, ...parts]), { level: 9 });
fs.writeFileSync(out, gz.toString('base64'));
console.log(`${names.length} 個 (${count.ref} 参照・${count.url} URL・${count.worker} Worker・${count.guard} 検査を置き換え) → ${out} (${gz.length * 4 / 3 | 0} 文字)`);
