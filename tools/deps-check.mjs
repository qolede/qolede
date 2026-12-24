// 【追加 0.440】ソース (src/ の .ts) の import の向きを確かめる。
//   node tools/deps-check.mjs           (決まりに反する import・新しい回り込みがあれば止まる)
//   node tools/deps-check.mjs --update  (今の回り込みを tools/deps-baseline.json に書き直す。減ったときに使う)
//   node tools/deps-check.mjs --list    (回り込みに入っている import を全部出す)
// 今ある回り込み (互いに import し合うファイルのまとまり) はそのまま認め (tools/deps-baseline.json)、
// 新しく増えたものと、下の決まりに反するものだけを止める。分けた部品が、また元の相互参照に戻らないようにするため。
// 型だけの import (import type、{ type A } だけのもの) は動くときには消えるので数えない。
// TypeScript 7 には JS から呼べる構文解析が無いので、行頭の import・export … from を正規表現で拾う
// (このソースは import をすべてファイルの先頭に、行頭から書いている)。
import fs from 'node:fs';
import path from 'node:path';
import { root, srcDir } from './assemble.mjs';

// 決まりの例外と回り込みの基準の置き場、src/ からの相対パス (/ 区切り)
const BASELINE = path.join(root, 'tools', 'deps-baseline.json');
const rel = (p) => path.relative(srcDir, p).split(path.sep).join('/');   // src からの道筋 (区切りは /)

// 決まり: from に当たるファイルは、to に当たるファイルを (動くときに) import しない
const RULES = [
  { name: '共通の部品 (common) は、ほかの分野を読まない', from: /^common\//, to: /^(app|office-core|cad-engine|tiff|pdfium)\// },
  { name: 'Office の読み取りは、画面と CAD を読まない', from: /^office-core\//, to: /^(app|cad-engine)\// },
  { name: 'CAD の読み取りは、画面と Office を読まない', from: /^cad-engine\//, to: /^(app|office-core)\// },
  { name: 'TIFF の復号は、画面を読まない', from: /^tiff\//, to: /^app\// },
  // 【追加 0.1012】docs/naming.md の 3 (base/ は土台。画面の部品を読まない)。0.1011 までは base/dataset-reset が画面の部品を 16 個読んでいた (0.1012 のレビュー R1)
  { name: '土台 (app/base) は、画面の部品 (shell・delivery・formats) を読まない', from: /^app\/base\//, to: /^app\/(shell|delivery|formats)\// },
  { name: '状態 (base/app-state・base/file-rec) は、画面の部品を読まない', from: /^app\/base\/(app-state|file-rec)\.ts$/, to: /^app\/(?!base\/(prelude|app-state|file-rec|read-log)\.ts$)/ },   // 【変更 0.998】置き場が base/ になった (0.997 までは 00-prelude と 02- の 3 つ)
];

// src/ の .ts を集める (vendor と .d.ts は除く)
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'vendor') walk(p, out); }
    else if (/\.ts$/.test(e.name) && !/\.d\.ts$/.test(e.name)) out.push(p);
  }
  return out;
}

// 1 つのファイルの、動くときの import 先 (src/ からの相対パス)
export function importsOf(text, file) {
  const out = [];
  const re = /^(import|export)\s+(type\s+)?([^;'"()=]*?)\s*(?:from\s*)?['"]([^'"]+)['"]/gm;
  for (const [, kw, typeKw, clause, spec] of text.matchAll(re)) {
    if (typeKw) continue;
    if (kw === 'export' && !/^(\*|\{)/.test(clause)) continue;   // export const … の中の文字は飛ばす
    const br = /^\{([^}]*)\}$/.exec(clause.trim());
    if (br && br[1].trim() && br[1].split(',').map(s => s.trim()).filter(Boolean).every(s => /^type\s/.test(s))) continue;
    if (!spec.startsWith('.')) continue;   // npm の部品
    let t = path.resolve(path.dirname(file), spec.replace(/\?.*$/, ''));
    if (!/\.(ts|js|mjs|json|css)$/.test(t)) t += fs.existsSync(t + '.ts') ? '.ts' : '';
    out.push(rel(t));
  }
  return out;
}

// src/ の全部の .ts の import の向きの表 (ファイル → import 先の並び)
export function graph() {
  const files = walk(srcDir).sort();
  const g = new Map();
  for (const f of files) g.set(rel(f), [...new Set(importsOf(fs.readFileSync(f, 'utf8'), f))].sort());
  return g;
}

// 強く連結した成分 (互いに行き来できるまとまり) の中の import を、回り込みとして出す
export function cycleEdges(g) {
  let idx = 0; const index = new Map(), low = new Map(), stack = [], on = new Set(), comp = new Map();
  const visit = (v) => {
    index.set(v, idx); low.set(v, idx); idx++; stack.push(v); on.add(v);
    for (const w of g.get(v) || []) {
      if (!g.has(w)) continue;
      if (!index.has(w)) { visit(w); low.set(v, Math.min(low.get(v), low.get(w))); }
      else if (on.has(w)) low.set(v, Math.min(low.get(v), index.get(w)));
    }
    if (low.get(v) === index.get(v)) { let w; do { w = stack.pop(); on.delete(w); comp.set(w, v); } while (w !== v); }
  };
  for (const v of g.keys()) if (!index.has(v)) visit(v);
  const edges = [];
  for (const [v, ws] of g) for (const w of ws) if (comp.has(w) && comp.get(w) === comp.get(v)) edges.push(v + ' -> ' + w);
  return edges.sort();
}

// 決まり (RULES) に反する import の一覧
export function ruleViolations(g) {
  const out = [];
  for (const [v, ws] of g) for (const w of ws) for (const r of RULES) if (r.from.test(v) && r.to.test(w)) out.push(r.name + ': ' + v + ' -> ' + w);
  return out.sort();
}

if (/deps-check\.mjs$/.test(process.argv[1] || '')) {   // 試験から import したときは動かさない
  const g = graph();
  const cycles = cycleEdges(g), bad = ruleViolations(g);
  const arg = process.argv[2];
  if (arg === '--list') { console.log(cycles.join('\n')); console.log('-- 回り込みの import ' + cycles.length + ' 件'); process.exit(0); }
  const base = fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, 'utf8')) : { rules: [], cycles: [] };
  if (arg === '--update') {
    fs.writeFileSync(BASELINE, JSON.stringify({ note: '今ある決まりの例外と回り込み。node tools/deps-check.mjs --update で書き直す。増やさないこと。', rules: bad, cycles }, null, 2) + '\n');
    console.log('tools/deps-baseline.json を書き直した (決まりの例外 ' + bad.length + ' 件、回り込み ' + cycles.length + ' 件)');
    process.exit(0);
  }
  const newBad = bad.filter(x => !base.rules.includes(x)), newCyc = cycles.filter(x => !base.cycles.includes(x));
  const goneBad = base.rules.filter(x => !bad.includes(x)), goneCyc = base.cycles.filter(x => !cycles.includes(x));
  for (const x of newBad) console.log('決まりに反する import: ' + x);
  for (const x of newCyc) console.log('新しい回り込み: ' + x);
  if (goneBad.length || goneCyc.length) console.log('消えた例外・回り込み ' + (goneBad.length + goneCyc.length) + ' 件 (node tools/deps-check.mjs --update で基準を減らせる)');
  console.log(`-- ファイル ${g.size}、決まりの例外 ${bad.length} 件、回り込みの import ${cycles.length} 件`);
  if (newBad.length || newCyc.length) process.exit(1);
}
