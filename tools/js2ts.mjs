// JS のモジュールを .ts に変える (一度だけ使う道具。0.294 で cad-engine に使った)。
//   node tools/js2ts.mjs src/cad-engine 00-model.js 09-transform.js ...   (ファイルを省くとフォルダの .js をすべて)
// ・クラスの中で this.x = … と代入している値を、TypeScript (5 系) が JS から推し量った型で、クラスの頭に宣言する
//   (TypeScript では、クラスの値は宣言が要る)。推し量れないものは any。
// ・ファイル名を .ts に変え、ほかのファイルの import の './x.js' を './x' にする。
// 処理は変えない。足すのは宣言だけ。
import fs from 'node:fs';
import path from 'node:path';
import ts from 'ts5';

const [dirArg, ...only] = process.argv.slice(2);
const dir = path.resolve(dirArg);
const all = fs.readdirSync(dir).filter(f => f.endsWith('.js'));
const targets = only.length ? only : all.filter(f => f !== 'ezjww-glue.js' && f !== 'worker.js' && f !== 'index.js');

const program = ts.createProgram(all.map(f => path.join(dir, f)), {
  allowJs: true, checkJs: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ['lib.es2023.d.ts', 'lib.dom.d.ts'], strict: false,
});
const checker = program.getTypeChecker();
const F = ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope;

for (const file of targets) {
  const full = path.join(dir, file);
  const sf = program.getSourceFile(full);
  let text = sf.text;
  const inserts = [];   // [位置, 文字]
  const visit = (node) => {
    if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
      const declared = new Set(node.members.filter(m => m.name && ts.isIdentifier(m.name)).map(m => m.name.text));
      const props = new Map();   // 名前 → 型の文字
      const scan = (n, inStatic) => {
        if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
            ts.isPropertyAccessExpression(n.left) && n.left.expression.kind === ts.SyntaxKind.ThisKeyword && !inStatic) {
          const name = n.left.name.text;
          if (!declared.has(name) && !props.has(name)) {
            const sym = checker.getSymbolAtLocation(n.left.name);
            let t = sym ? checker.getTypeOfSymbolAtLocation(sym, n.left) : null;
            let s = t ? checker.typeToString(checker.getBaseTypeOfLiteralType(t), node, F) : 'any';
            if (!s || /\bimport\(|=>|^\{|typeof /.test(s) && s.length > 120) s = 'any';
            if (s === 'undefined' || s === 'null' || s === 'never' || s === 'never[]') s = 'any';
            props.set(name, s);
          }
        }
        // 入れ子のクラスと、ふつうの function (this が別物) は見ない
        if (n !== node && (ts.isClassLike(n) || ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n))) return;
        ts.forEachChild(n, c => scan(c, inStatic || (ts.isMethodDeclaration(n) || ts.isPropertyDeclaration(n)) && n.modifiers?.some(m => m.kind === ts.SyntaxKind.StaticKeyword)));
      };
      for (const m of node.members) scan(m, !!m.modifiers?.some(x => x.kind === ts.SyntaxKind.StaticKeyword));
      if (props.size) {
        const open = text.indexOf('{', (node.heritageClauses?.at(-1) ?? node.name ?? node).end);
        const lineStart = text.lastIndexOf('\n', node.getStart(sf)) + 1;
        const ind = text.slice(lineStart, node.getStart(sf)).match(/^\s*/)[0] + '  ';
        const decl = [...props].map(([n, s]) => `${ind}declare ${n}: ${s};`).join('\n');
        // 開き括弧の行の終わり (同じ行の注釈の後) に入れる
        const eol = text.indexOf('\n', open);
        inserts.push([eol, '\n' + ind + '// 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)\n' + decl]);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  for (const [p, s] of inserts.sort((a, b) => b[0] - a[0])) text = text.slice(0, p) + s + text.slice(p);
  text = text.replace(/(from '\.\/[^']+)\.js'/g, "$1'");
  fs.writeFileSync(full.replace(/\.js$/, '.ts'), text);
  fs.rmSync(full);
  console.log(file + ' → .ts (宣言を足したクラス ' + inserts.length + ')');
}
// 変えていないファイルの import も、拡張子なしにそろえる
for (const f of fs.readdirSync(dir).filter(f => /\.(js|ts)$/.test(f))) {
  const p = path.join(dir, f), t = fs.readFileSync(p, 'utf8');
  const u = t.replace(/(from '\.\/[^']+)\.js'/g, "$1'").replace(/(export \* from '\.\/[^']+)\.js'/g, "$1'");
  if (u !== t) fs.writeFileSync(p, u);
}
