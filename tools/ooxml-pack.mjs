// @silurus/ooxml の dist から、HTML に埋め込む qd-ooxml-pack (src/vendor/packs/qd-ooxml-pack.b64) を作る。【追加 0.391】
// 0.88.0 を埋め込んだときの手順はフォルダに残っていなかったので、0.88.0 の埋め込みと npm の dist を比べて同じ変換を作り直した。
//
//   node tools/ooxml-pack.mjs <dist のフォルダ> [出力 .b64] [--legacy <@silurus/ooxml-legacy-office の dist>] [--odf <@silurus/ooxml-opendocument の dist>] [--charts <前の版の @silurus/ooxml の dist>] [--legacy-prev <前の版の @silurus/ooxml-legacy-office の dist>] [--list]
// 【追加 0.1115】--odf: odt・ods・odp を本体の Word・Excel・PowerPoint の形に直して読む別部品 (@silurus/ooxml-opendocument、MIT)。同じ埋め込みに入れる
//
// 中身: [見出しの長さ 4 バイト LE][見出し JSON {名前: {t: 'js'|'wasm', o, n}}][部品の本文をつなげたもの] を Brotli で縮めて base64 (1 行。tools/pack-codec.mjs。0.9711 までは gzip)。
// 展開と読み込みは src/app/formats/office/ooxml-lib.ts の OoxmlLib。変換の宣言は src/common/lib-patches.mjs の BUILD_PATCHES。変換は次のとおり (http(s) で開いたときの動きは元のまま):
//   ・モジュール同士の参照 "./名前" (import … from・import()・new URL(…, import.meta.url).href) を "@@QD:名前@@" にする。
//     OoxmlLib.url が Blob URL (wasm は data: URL) に差し替える。
//   ・Worker を Blob URL で起こす所は、file:// のときは起こさずに、元からある data: URL の道へ回す
//     (file:// のページから作った Worker は Blob URL を読めない)。
//   ・入れないもの: node.mjs (Node 向け)、assets/ (描画を Worker で行う方式の部品)。
//     参照は残るので、読もうとしたら OoxmlLib.url の「同梱していない部品」の例外になる。
import fs from 'node:fs';
import path from 'node:path';
import { encodePack } from './pack-codec.mjs';   // 【変更 0.9712】gzip → Brotli
import { BUILD_GROUPS, BUILD_PATCHES, CHART_ENGINE, LEGACY_PREV, LINK_GUARD } from '../src/common/lib-patches.mjs';   // 【変更 0.529】書き換えの宣言は台帳に集めた

const args = process.argv.slice(2);
const list = args.includes('--list');
// 【追加 0.485】doc・xls・ppt を読む別部品 (@silurus/ooxml-legacy-office) の dist。同じ埋め込みに入れる
const li = args.indexOf('--legacy');
const legacy = li >= 0 ? args[li + 1] : null;
const oi = args.indexOf('--odf');
const odf = oi >= 0 ? args[oi + 1] : null;
// 【追加 0.14241】--charts: グラフを描く部品だけを取る前の版の dist (台帳の CHART_ENGINE)。グラフの直し (CHART_CLIP・CHART_TITLE) を当てた描き手を使い続ける
const ci = args.indexOf('--charts');
const charts = ci >= 0 ? args[ci + 1] : null;
// 【追加 0.14291】--legacy-prev: .ppt の読みだけを取る前の版の別部品の dist (台帳の LEGACY_PREV)
const pi = args.indexOf('--legacy-prev');
const legacyPrev = pi >= 0 ? args[pi + 1] : null;
const [dist, out = 'src/vendor/packs/qd-ooxml-pack.b64'] = args.filter((a, i) => !a.startsWith('--') && [li, oi, ci, pi].every((k) => k < 0 || i !== k + 1));
if (!dist) { console.error('使い方: node tools/ooxml-pack.mjs <@silurus/ooxml の dist> [出力 .b64] [--legacy <@silurus/ooxml-legacy-office の dist>] [--odf <…>] [--charts <前の版の dist>] [--list]'); process.exit(1); }

// 入れない部品 (Node 用の入口)
const SKIP = new Set(['node.mjs']);
const where = new Map();   // 部品の名前 → フォルダ
for (const d of [dist, legacy, odf].filter(Boolean)) for (const n of fs.readdirSync(d)) {
  if (!fs.statSync(path.join(d, n)).isFile() || SKIP.has(n) || !/\.(m?js|wasm)$/.test(n)) continue;
  if (where.has(n)) { console.error('部品の名前が重なっています: ' + n); process.exit(1); }
  where.set(n, d);
}
// 【追加 0.14241】グラフを描く部品を前の版に入れ替える。入口 (CHART_ENGINE.entry と roots) から参照をたどって足し、今の版の入口への参照は前の版の名前にする
const renamed = new Map();   // 今の版の部品の名前 → 前の版の名前
if (charts) {
  const entryOf = (files) => { const f = files.filter((n) => n.startsWith(CHART_ENGINE.entry)); if (f.length !== 1) { console.error('グラフの入口の部品が ' + f.length + ' 個あります (' + CHART_ENGINE.entry + ')。'); process.exit(1); } return f[0]; };
  const oldEntry = entryOf(fs.readdirSync(charts)), newEntry = entryOf([...where.keys()]);
  const todo = [oldEntry, ...CHART_ENGINE.roots], seen = new Set();
  while (todo.length) {
    const n = todo.pop();
    if (seen.has(n)) continue;
    seen.add(n);
    const body = fs.readFileSync(path.join(charts, n));
    if (where.has(n) && !CHART_ENGINE.roots.includes(n) && !body.equals(fs.readFileSync(path.join(where.get(n), n)))) { console.error('前の版と今の版で、名前が同じで中身が違う部品があります: ' + n); process.exit(1); }
    where.set(n, charts);
    for (const m of body.toString('utf8').matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*)"\.\/([^"]+)"/g)) todo.push(m[1]);
  }
  if (newEntry !== oldEntry) { where.delete(newEntry); renamed.set(newEntry, oldEntry); }
  // 今の版の描き手のうち、どこからも参照されなくなったものは入れない
  const refers = (n) => [...where].some(([m, d]) => m !== n && /\.m?js$/.test(m) && fs.readFileSync(path.join(d, m), 'utf8').includes('"./' + n + '"'));
  for (let again = true; again;) {
    again = false;
    for (const [n, d] of where) if (d !== charts && CHART_ENGINE.replaced.some((p) => n.startsWith(p)) && !refers(n)) { where.delete(n); again = true; }
  }
}
// 【追加 0.14291】.ppt の読み (入口・本体・wasm) を前の版に入れ替える。入口が読む補助の部品は参照をたどって足す
if (legacyPrev) {
  const todo = LEGACY_PREV.formats.flatMap((f) => [f + '.mjs', 'legacy-' + f + '-source-module.mjs', 'legacy_' + f + '_direct_bg.wasm']), seen = new Set();
  while (todo.length) {
    const n = todo.pop();
    if (seen.has(n)) continue;
    seen.add(n);
    where.set(n, legacyPrev);
    if (!n.endsWith('.wasm')) for (const m of fs.readFileSync(path.join(legacyPrev, n), 'utf8').matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*)"\.\/([^"]+)"/g)) todo.push(m[1]);
  }
}
const names = [...where.keys()].sort();
const have = new Set(names);
const count = Object.fromEntries(BUILD_PATCHES.map(p => [p.id, 0]));

// 1 つの JS の部品に組み立ての直し (BUILD_PATCHES) を当てる。直しごとに当てた数を数え、相対の import が残れば知らせる
function convert(name, src) {
  if (where.get(name) !== charts) for (const [a, b] of renamed) src = src.replaceAll('"./' + a + '"', '"./' + b + '"');   // 【追加 0.14241】
  for (const p of BUILD_PATCHES) {
    if (p.when && !p.when.test(src)) continue;
    const fn = p.replacer(have);
    src = src.replace(p.find, (...g) => { const r = fn(...g); if (r === null) return g[0]; count[p.id]++; return r; });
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
// 文書の中のリンクの先を絞る所 (台帳の LINK_GUARD) が、台帳に書いた 1 つの部品にあるか
const guarded = names.filter((n) => !n.endsWith('.wasm') && parts[names.indexOf(n)].toString('utf8').includes(LINK_GUARD.find));
if (guarded.length !== 1 || guarded[0] !== LINK_GUARD.part) { console.error('リンクの制限を入れる所が台帳と違います (' + guarded.join(', ') + ')。src/common/lib-patches.mjs の LINK_GUARD を直してください。'); process.exit(1); }
// 【変更 0.529】置き換えの数を台帳と比べる。合わなければ出力しない (0.528 までは数を出すだけで、旧形式の検査の 0 か所だけを止めていた)
if (legacy) {
  const groups = new Map(Object.keys(BUILD_GROUPS).map(g => [g, 0]));
  const bad = [];
  for (const p of BUILD_PATCHES) {
    if (p.group) groups.set(p.group, groups.get(p.group) + count[p.id]);
    else {
      // 【変更 0.762】after のあるものは、埋め込み全体で置き換えた形の数を数える (試験 lib-patches.test.ts と同じ数え方)。
      //   旧形式の部品 (legacy-source) は元から "data:" を許す所を 1 つ持っているので、置き換えた回数は台帳より 1 少ない
      const n = p.after ? parts.reduce((a, b, i) => a + (names[i].endsWith('.wasm') ? 0 : (b.toString('utf8').match(p.after) || []).length), 0) : count[p.id];
      if (n !== p.expected) bad.push(p.id + ' ' + n + ' (台帳は ' + p.expected + ')');
    }
  }
  for (const [g, n] of groups) if (n !== BUILD_GROUPS[g].expected) bad.push(g + ' ' + n + ' (台帳は ' + BUILD_GROUPS[g].expected + ')');
  if (bad.length) { console.error('置き換えの数が台帳と合いません: ' + bad.join('、') + '。ライブラリを上げたなら、中身を確かめて src/common/lib-patches.mjs を直してください。'); process.exit(1); }
  if (!legacyPrev) { console.error('配る埋め込みには --legacy-prev (' + LEGACY_PREV.name + ' ' + LEGACY_PREV.version + ' の dist) を付けます'); process.exit(1); }
  if (!charts) { console.error('配る埋め込みには --charts (' + CHART_ENGINE.name + ' ' + CHART_ENGINE.version + ' の dist) を付けます'); process.exit(1); }
} else console.warn('--legacy が無いので、置き換えの数は台帳と比べません (配る埋め込みには --legacy を付けます)');
const h = Buffer.from(JSON.stringify(head), 'utf8');
const len = Buffer.alloc(4);
len.writeUInt32LE(h.length, 0);
const b64 = encodePack(Buffer.concat([len, h, ...parts])).trimEnd();
fs.writeFileSync(out, b64);
console.log(`${names.length} 個 (${BUILD_PATCHES.map(p => p.id + ' ' + count[p.id]).join('・')}) → ${out} (${b64.length} 文字)`);
