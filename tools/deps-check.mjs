// ファイルごとのモジュールに分ける前の確かめ (tools/modularize.mjs の前に使う)。
//   node tools/deps-check.mjs app
// 1) ほかのファイルの let・var に代入している所 (import した名前には代入できない)
// 2) ES モジュールの読み込み順 (入口から import を順にたどった後順) で、まだ読まれていないファイルの
//    const・let・class を、読み込み時に使っている所 (TDZ で止まる)。関数の宣言は先に用意されるので数えない。
import ts from 'ts5';
import { analyze } from './deps.mjs';

const dirName = process.argv[2];
const { info, owner } = analyze(dirName);
const declKind = new Map();
for (const fi of info) for (const st of fi.sf.statements) {
  if (ts.isFunctionDeclaration(st) && st.name) declKind.set(st.name.text, 'function');
  else if (ts.isClassDeclaration(st) && st.name) declKind.set(st.name.text, 'class');
  else if (ts.isVariableStatement(st)) {
    const k = st.declarationList.flags & ts.NodeFlags.Const ? 'const' : st.declarationList.flags & ts.NodeFlags.Let ? 'let' : 'var';
    for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) declKind.set(d.name.text, k);
  }
}
// 1) 代入
let bad = 0;
for (const fi of info) {
  const visit = (n) => {
    let target = null;
    if (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment) target = n.left;
    if ((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken)) target = n.operand;
    if (target && ts.isIdentifier(target) && owner.has(target.text) && owner.get(target.text) !== fi.file) {
      console.log(`代入: ${fi.file}:${fi.sf.getLineAndCharacterOfPosition(target.getStart(fi.sf)).line + 1} ${target.text} (持ち主 ${owner.get(target.text)}, ${declKind.get(target.text)})`);
      bad++;
    }
    ts.forEachChild(n, visit);
  };
  visit(fi.sf);
}
// 2) 読み込み順
const deps = new Map(info.map(fi => [fi.file, [...new Set([...fi.uses.keys()].map(n => owner.get(n)))].sort()]));
const order = [], state = new Map();
const dfs = (f) => { if (state.has(f)) return; state.set(f, 1); for (const d of deps.get(f)) dfs(d); order.push(f); };
for (const fi of info) dfs(fi.file);   // index が順に export * する
const pos = new Map(order.map((f, i) => [f, i]));
for (const fi of info) for (const [n, u] of fi.uses) {
  if (!u.eager) continue;
  const o = owner.get(n);
  if (declKind.get(n) !== 'function' && pos.get(o) > pos.get(fi.file)) {
    console.log(`読み込み順: ${fi.file}:${u.line} が読み込み時に ${n} (${o}, ${declKind.get(n)}) を使うが、${o} の方が後に読まれる`);
    bad++;
  }
}
console.log('読み込み順: ' + order.join(' → '));
console.log(bad ? `問題 ${bad} 件` : '問題なし');
