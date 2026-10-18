// .ts に変えたあとに残る型の指摘のうち、JS では普通だった書き方 (後から値を足すオブジェクト、unknown の要素など) を、
// 動きを変えずに通す (一度だけ使う道具。0.297 で office-core に使った)。
//   node tools/ts-fix-any.mjs src/office-core
// ・指摘の元の変数がふつうの宣言 (const x = {…} や引数) なら、その宣言に : any を付ける
// ・そうでなければ、その式を (式 as any) で包む
// 何度か回して、指摘が無くなるか減らなくなるまで続ける。
import fs from 'node:fs';
import path from 'node:path';
import ts from 'ts5';

const dir = path.resolve(process.argv[2]);
const CODES = new Set([2339, 2353, 2740, 2556, 2362, 2363, 2365, 2554, 2345, 2794]);
const opts = { noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
  lib: ['lib.es2023.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'], strict: false, skipLibCheck: true };
let prev = Infinity;
for (let round = 1; round <= 8; round++) {
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.ts')).map(f => path.join(dir, f));
  const program = ts.createProgram(files, opts);
  const checker = program.getTypeChecker();
  const diags = ts.getPreEmitDiagnostics(program).filter(d => d.file && d.file.fileName.startsWith(dir.replace(/\\/g, '/')) && CODES.has(d.code));
  console.log('回 ' + round + ': 指摘 ' + diags.length);
  if (!diags.length || diags.length >= prev) break;
  prev = diags.length;
  const edits = new Map();   // ファイル → Map(位置 → 文字) / 包む [start, end]
  const add = (sf, kind, a, b) => {
    if (!edits.has(sf.fileName)) edits.set(sf.fileName, { ins: new Map(), wrap: [] });
    const e = edits.get(sf.fileName);
    if (kind === 'ins') e.ins.set(a, ': any'); else if (!e.wrap.some(([x, y]) => x <= a && b <= y)) e.wrap.push([a, b]);
  };
  for (const d of diags) {
    const sf = d.file;
    // 指摘の位置にある一番小さい式
    let node = null;
    const find = (n) => { if (d.start >= n.getStart(sf) && d.start < n.end) { node = n; ts.forEachChild(n, find); } };
    find(sf);
    if (!node) continue;
    let target = node;
    if (d.code === 2339 || d.code === 2353) {
      // obj.prop の obj を見る (指摘は prop の位置)
      if (node.parent && ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) target = node.parent.expression;
      else if (d.code === 2353) { let p = node; while (p && !ts.isObjectLiteralExpression(p)) p = p.parent; target = p; }
    } else if (d.code === 2345) {
      // 引数の型が合わない: 呼び出しの引数そのものを包む
      let p = node; while (p.parent && !((ts.isCallExpression(p.parent) || ts.isNewExpression(p.parent)) && p.parent.arguments && p.parent.arguments.includes(p))) p = p.parent;
      target = p.parent ? p : null;
    } else if (d.code === 2554 || d.code === 2794) {
      let p = node; while (p && !ts.isCallExpression(p) && !ts.isNewExpression(p)) p = p.parent; target = p ? p.expression : null;
    } else if (d.code === 2556) {
      let p = node; while (p && !ts.isSpreadElement(p)) p = p.parent; target = p ? p.expression : node;
    } else {
      while (target.parent && !ts.isExpression(target) ) target = target.parent;
    }
    if (!target) continue;
    // 宣言に : any を付けられるか
    const sym = ts.isIdentifier(target) ? checker.getSymbolAtLocation(target) : null;
    const decl = sym && sym.valueDeclaration;
    if (decl && (ts.isVariableDeclaration(decl) && !decl.type && !ts.isForOfStatement(decl.parent.parent) && !ts.isForInStatement(decl.parent.parent) && ts.isIdentifier(decl.name)
      || ts.isParameter(decl) && !decl.type && ts.isIdentifier(decl.name)) && decl.getSourceFile() === sf) {
      add(sf, 'ins', decl.name.end + (ts.isParameter(decl) && decl.questionToken ? 1 : 0));
    } else {
      add(sf, 'wrap', target.getStart(sf), target.end);
    }
  }
  for (const [f, { ins, wrap }] of edits) {
    let t = fs.readFileSync(f, 'utf8');
    const ops = [...[...ins].map(([p, s]) => ({ p, s, order: 0 })), ...wrap.flatMap(([a, b]) => [{ p: b, s: ' as any)', order: 1 }, { p: a, s: '(', order: 2 }])];
    ops.sort((x, y) => y.p - x.p || x.order - y.order);
    for (const o of ops) t = t.slice(0, o.p) + o.s + t.slice(o.p);
    fs.writeFileSync(f, t);
  }
}
