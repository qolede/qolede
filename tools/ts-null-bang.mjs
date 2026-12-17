// null の検査 (--strictNullChecks) で「null・undefined かもしれない」(TS2531・2532・2533・18047・18048・18049) と
// 言われた式の後ろに ! を付ける (前で確かめている・必ずある、という今の書き方を TypeScript に伝えるだけ。動きは変わらない)。
// ページの部品を引く const (document.getElementById(...) など) を 2 か所以上で言われたら、使う所ではなく引いた所に 1 つだけ付ける。
// 指摘の多いファイルの下ごしらえに使い、付けた所を見直して、残りは手で直す (0.360)。
// 【追加 0.372】--args を付けると、引数に null・undefined かもしれない値を渡している所 (TS2345 で、外せば渡せるもの) にも付ける。
//   node tools/ts-null-bang.mjs [--args] src/app/shell/touch-ui.ts [ほかのファイル ...]
import fs from 'node:fs';
import path from 'node:path';
import ts from 'ts5';
import { root } from './assemble.mjs';

const withArgs = process.argv.includes('--args');
const targets = new Set(process.argv.slice(2).filter(a => a !== '--args').map(f => path.resolve(root, f).replaceAll('\\', '/')));
const cfg = ts.parseJsonConfigFileContent(ts.readConfigFile(path.join(root, 'tsconfig.json'), ts.sys.readFile).config, ts.sys, root);
const program = ts.createProgram(cfg.fileNames, { ...cfg.options, strictNullChecks: true, noEmit: true });
const checker = program.getTypeChecker();
// 「null・undefined かもしれない」の指摘の番号と、ページの部品を引く関数の名前
const CODES = new Set([2531, 2532, 2533, 18047, 18048, 18049]);
const LOOKUP = /^(getElementById|querySelector|closest|getContext)$/;

// 式の範囲とちょうど同じノード
const nodeAt = (sf, start, end) => {
  let hit = null;
  const visit = (n) => {
    if (n.getStart(sf) <= start && n.end >= end) {
      if (n.getStart(sf) === start && n.end === end) hit = n;
      ts.forEachChild(n, visit);
    }
  };
  visit(sf);
  return hit;
};
// const x = document.getElementById(...) の x なら、その宣言 (でなければ null)
const lookupDecl = (n) => {
  if (!ts.isIdentifier(n)) return null;
  const sym = checker.getSymbolAtLocation(n);
  const decl = sym && sym.valueDeclaration;
  if (!decl || !ts.isVariableDeclaration(decl) || !decl.initializer || decl.type || !(ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const)) return null;
  let init = decl.initializer;
  while (ts.isAsExpression(init) || ts.isParenthesizedExpression(init)) init = init.expression;
  return ts.isCallExpression(init) && ts.isPropertyAccessExpression(init.expression) && LOOKUP.test(init.expression.name.text) ? decl : null;
};

const found = [];
const uses = new Map();   // 宣言 → 言われた数
for (const d of ts.getPreEmitDiagnostics(program)) {
  if (!d.file || !targets.has(d.file.fileName.replaceAll('\\', '/'))) continue;
  if (!CODES.has(d.code) && !(withArgs && d.code === 2345)) continue;
  const n = nodeAt(d.file, d.start, d.start + d.length);
  if (!n) { console.log('見つからない', d.file.fileName, d.start); continue; }
  if (d.code === 2345) {
    // 渡す値の型から null・undefined を外すと、受ける型に合うときだけ
    const param = checker.getContextualType(n);
    const arg = checker.getTypeAtLocation(n);
    const nn = arg && checker.getNonNullableType(arg);
    if (!param || !arg || nn === arg || !checker.isTypeAssignableTo(nn, param)) continue;
  }
  const decl = lookupDecl(n);
  if (decl) uses.set(decl, (uses.get(decl) || 0) + 1);
  found.push({ d, n, decl });
}
const edits = new Map();   // ファイル名 → Set(! を入れる位置)
for (const { d, n, decl } of found) {
  const sf = d.file;
  const pos = (decl && decl.getSourceFile() === sf && uses.get(decl) >= 2) ? decl.initializer.end : d.start + d.length;
  if (!edits.has(sf.fileName)) edits.set(sf.fileName, new Set());
  edits.get(sf.fileName).add(pos);
}
for (const [file, set] of edits) {
  let text = fs.readFileSync(file, 'utf8');
  const poss = [...set].sort((a, b) => b - a);
  for (const p of poss) if (text[p] !== '!') text = text.slice(0, p) + '!' + text.slice(p);
  fs.writeFileSync(file, text);
  console.log(path.relative(root, file) + ': ! を ' + poss.length + ' か所');
}
