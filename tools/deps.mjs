// 1 つの有効範囲につないで使っているフォルダ (index.json の順) について、ファイルごとの
// トップレベルの宣言と、ほかのファイルの名前をどこで使っているかを TypeScript の構文木で調べる。
//   node tools/deps.mjs cad-engine            (依存の表と、循環・読み込み時の使用を出す)
//   node tools/deps.mjs cad-engine --json     (機械向け)
import fs from 'node:fs';
import path from 'node:path';
import ts from 'ts5';   // TypeScript 7 には JS から使う構文木の API が無いので、5 系を別名で入れて使う
import { srcDir } from './assemble.mjs';

export function analyze(dirName) {
  const dir = path.join(srcDir, dirName);
  const { files } = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
  const info = files.map(f => {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    const sf = ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const decls = [];
    for (const st of sf.statements) {
      if ((ts.isClassDeclaration(st) || ts.isFunctionDeclaration(st)) && st.name) decls.push({ name: st.name.text, pos: st.getStart(sf), fn: ts.isFunctionDeclaration(st) });
      else if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) decls.push({ name: d.name.text, pos: st.getStart(sf) });
    }
    return { file: f, text, sf, decls };
  });
  const owner = new Map();
  for (const fi of info) for (const d of fi.decls) owner.set(d.name, fi.file);
  for (const fi of info) {
    const uses = new Map();   // 名前 → { eager: 読み込み時に使うか }
    const visit = (node, depth) => {
      // 関数・メソッドの中は呼ばれたときに動く (depth > 0)。クラスの extends・静的な初期化・トップレベルの文は読み込み時に動く。
      let d = depth;
      if (ts.isFunctionLike(node) && !ts.isClassStaticBlockDeclaration(node)) d = depth + 1;
      if (ts.isPropertyDeclaration(node) && !node.modifiers?.some(m => m.kind === ts.SyntaxKind.StaticKeyword)) d = depth + 1;
      if (ts.isIdentifier(node) && owner.has(node.text) && owner.get(node.text) !== fi.file) {
        const p = node.parent;
        const isProp = p && ((ts.isPropertyAccessExpression(p) && p.name === node) || (ts.isPropertyAssignment(p) && p.name === node) ||
          (ts.isMethodDeclaration(p) && p.name === node) || (ts.isPropertyDeclaration(p) && p.name === node) || (ts.isShorthandPropertyAssignment(p) && false));
        if (!isProp) {
          const u = uses.get(node.text) || { eager: false };
          if (d === 0 && !u.eager) { u.eager = true; u.line = fi.sf.getLineAndCharacterOfPosition(node.getStart(fi.sf)).line + 1; }
          uses.set(node.text, u);
        }
      }
      ts.forEachChild(node, c => visit(c, d));
    };
    visit(fi.sf, 0);
    fi.uses = uses;
  }
  return { info, owner };
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}` || process.argv[1].endsWith('deps.mjs')) {
  const dirName = process.argv[2];
  const { info, owner } = analyze(dirName);
  const edges = {};
  for (const fi of info) {
    const by = {};
    for (const [n, u] of fi.uses) { const o = owner.get(n); (by[o] = by[o] || []).push(n + (u.eager ? '*' : '')); }
    edges[fi.file] = by;
  }
  if (process.argv.includes('--json')) { console.log(JSON.stringify(edges, null, 2)); process.exit(0); }
  for (const fi of info) {
    console.log(`${fi.file}  (宣言 ${fi.decls.length})`);
    for (const [o, ns] of Object.entries(edges[fi.file])) console.log(`   ← ${o}: ${ns.join(', ')}`);
  }
  // 循環
  const order = info.map(f => f.file);
  console.log('-- 後ろのファイルの名前を使っているもの (循環のもと)。* は読み込み時に使う');
  for (const fi of info) for (const [o, ns] of Object.entries(edges[fi.file]))
    if (order.indexOf(o) > order.indexOf(fi.file)) console.log(`   ${fi.file} → ${o}: ${ns.join(', ')}`);
}
