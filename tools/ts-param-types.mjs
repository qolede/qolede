// 型の無い引数のうち、そのまま this.値 に入れているものに、その値の宣言の型を付ける (0.308 で使った)。動きは変えない。
//   node tools/ts-param-types.mjs src/cad-engine/00-model.ts …
// 例: declare startPt: Point2D; … constructor(start, end, props) { this.startPt = start; … }
//     → constructor(start: Point2D, end, props)
// 付けたあとに型検査で合わないと言われたら、その引数の型は外す (回す)。
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import ts from 'ts5';
import { root } from './assemble.mjs';

const files = process.argv.slice(2).map(f => path.resolve(f));
const added = [];   // [ファイル, 引数名の終わりの位置の目印]
for (const file of files) {
  let text = fs.readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const ins = [];
  const visit = (node) => {
    if (ts.isClassLike(node)) {
      const fieldType = new Map();
      for (const m of node.members) if (ts.isPropertyDeclaration(m) && m.type && ts.isIdentifier(m.name)) {
        const t = m.type.getText(sf);
        if (t !== 'any') fieldType.set(m.name.text, t);
      }
      for (const m of node.members) {
        if (!(ts.isConstructorDeclaration(m) || ts.isMethodDeclaration(m)) || !m.body) continue;
        for (const p of m.parameters) {
          if (p.type || !ts.isIdentifier(p.name) || p.initializer) continue;
          let ty = null;
          const scan = (n) => {
            if (ty) return;
            if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(n.left) &&
                n.left.expression.kind === ts.SyntaxKind.ThisKeyword && ts.isIdentifier(n.right) && n.right.text === p.name.text &&
                fieldType.has(n.left.name.text)) ty = fieldType.get(n.left.name.text);
            ts.forEachChild(n, scan);
          };
          scan(m.body);
          if (ty) ins.push([p.name.end + (p.questionToken ? 1 : 0), ': ' + ty]);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  for (const [pos, s] of ins.sort((a, b) => b[0] - a[0])) text = text.slice(0, pos) + s + text.slice(pos);
  fs.writeFileSync(file, text);
  console.log(path.basename(file) + ': 型を付けた引数 ' + ins.length);
}
const tsc = () => { try { execFileSync(process.execPath, [path.join(root, 'node_modules/typescript/bin/tsc'), '-p', path.join(root, 'tsconfig.json'), '--pretty', 'false'], { encoding: 'utf8', maxBuffer: 1 << 26 }); return []; } catch (e) { return ((e.stdout || '') + (e.stderr || '')).split('\n').filter(l => / error TS/.test(l)); } };
console.log('型検査の指摘 ' + tsc().length);
