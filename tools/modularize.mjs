// 1 つの有効範囲につないで使っていたフォルダ (index.json の順) を、ファイルごとに import / export を持つ
// 本当の ES モジュールに書き換える (一度だけ使う道具。0.293 で cad-engine に使った)。
//   node tools/modularize.mjs cad-engine 6
//   2 つ目の数は、トップレベルの字下げ。各行からその分を外す。
// ・トップレベルの宣言の前に export を付ける
// ・ほかのファイルの名前を使っていれば、その名前を import する (構文木で調べる。注釈や文字の中は数えない)
// ・index.js を作り、すべてのファイルを export * で束ねる
import fs from 'node:fs';
import path from 'node:path';
import ts from 'ts5';
import { srcDir } from './assemble.mjs';
import { analyze } from './deps.mjs';

const [dirName, indentArg] = process.argv.slice(2);
const indent = Number(indentArg || 0);
const dir = path.join(srcDir, dirName);
const { info, owner } = analyze(dirName);

for (const fi of info) {
  // export を付ける位置 (後ろから順に入れる)
  let text = fi.text;
  const starts = fi.sf.statements.filter(st =>
    ((ts.isClassDeclaration(st) || ts.isFunctionDeclaration(st)) && st.name) || ts.isVariableStatement(st)).map(st => st.getStart(fi.sf));
  for (const p of starts.sort((a, b) => b - a)) text = text.slice(0, p) + 'export ' + text.slice(p);
  // 字下げを外す。【変更 0.299】複数行の文字 (テンプレート文字列など) の中の行は、中身が変わるので外さない
  if (indent) {
    const pad = ' '.repeat(indent);
    const sf2 = ts.createSourceFile(fi.file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const keep = [];
    const v = (n) => { if ((ts.isTemplateLiteral(n) || ts.isStringLiteral(n)) && n.getText(sf2).includes('\n')) keep.push([n.getStart(sf2), n.end]); ts.forEachChild(n, v); };
    v(sf2);
    let off = 0;
    text = text.split('\n').map(l => {
      const start = off; off += l.length + 1;
      if (keep.some(([a, b]) => start > a && start < b)) return l;
      return l.startsWith(pad) ? l.slice(indent) : l.trimStart() === '' ? '' : l;
    }).join('\n');
  }
  // import
  const by = {};
  for (const [n] of fi.uses) { const o = owner.get(n); (by[o] = by[o] || []).push(n); }
  const imports = Object.keys(by).sort().map(o => `import { ${by[o].sort().join(', ')} } from './${o}';`);
  if (imports.length) text = imports.join('\n') + '\n' + text;
  fs.writeFileSync(path.join(dir, fi.file), text);
  console.log(fi.file + ': export ' + starts.length + ' / import ' + Object.values(by).flat().length);
}
const idx = info.map(fi => `export * from './${fi.file}';`).join('\n') + '\n';
fs.writeFileSync(path.join(dir, 'index.js'), '// CAD の読み取りの部品をまとめて出す。【追加 0.293】\n' + idx);
