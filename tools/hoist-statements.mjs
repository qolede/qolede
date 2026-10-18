// つないで使うフォルダ (index.json の順) から、宣言でないトップレベルの文 (init の呼び出し・イベントの登録など) を
// 抜き出し、元の順のまま最後のファイルに集める (一度だけ使う道具。0.298 で app に使った)。
//   node tools/hoist-statements.mjs app 23-start.js
// 宣言の初期化は Map や DOM の要素を取るだけで、これらの文の結果を使わないので (tools/toplevel-survey.mjs で確かめた)、
// 文をすべての宣言の後に回しても動きは変わらない。各ファイルを宣言だけにして、モジュールに分ける準備をする。
import fs from 'node:fs';
import path from 'node:path';
import ts from 'ts5';
import { srcDir } from './assemble.mjs';

const [dirName, outName] = process.argv.slice(2);
const dir = path.join(srcDir, dirName);
const idxPath = path.join(dir, 'index.json');
const idx = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
let out = '// =================================================================================================\n' +
  '// 【追加 0.298】起動時に動かす文 (init の呼び出し・イベントの登録・window への公開)。\n' +
  '// 0.297 までは各ファイルの中に宣言と混ざって書かれていた。順番はそのままで、ここに集めた (tools/hoist-statements.mjs)。\n' +
  '// ここはすべての宣言の後に動く。新しく起動時の処理を足すときは、ここに足す。\n' +
  '// =================================================================================================\n';
let moved = 0;
for (const f of idx.files) {
  const p = path.join(dir, f);
  const text = fs.readFileSync(p, 'utf8');
  const sf = ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true);
  const take = sf.statements.filter(st => !(ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isVariableStatement(st)));
  if (!take.length) continue;
  let rest = text, chunk = '';
  for (const st of [...take].reverse()) {
    // 文の前の注釈も一緒に動かす (前の行の終わりから)
    const a = st.getFullStart(), b = st.end;
    chunk = text.slice(a, b) + chunk;
    rest = rest.slice(0, a) + rest.slice(b);
  }
  fs.writeFileSync(p, rest);
  out += `\n// ---- ${f} から ------------------------------------------------------------------------\n` + chunk.replace(/^\n+/, '') + '\n';
  moved += take.length;
  console.log(f + ': ' + take.length + ' 文');
}
fs.writeFileSync(path.join(dir, outName), out);
idx.files.push(outName);
fs.writeFileSync(idxPath, JSON.stringify(idx, null, 2) + '\n');
console.log('合わせて ' + moved + ' 文を ' + outName + ' へ');
