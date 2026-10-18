// つないで使うフォルダ (index.json の順) の、トップレベルの文を種類ごとに数える。
// 宣言でない文 (呼び出し・代入・if など) と、初期化で関数を呼ぶ宣言を出す。
//   node tools/toplevel-survey.mjs app
import fs from 'node:fs';
import path from 'node:path';
import ts from 'ts5';
import { srcDir } from './assemble.mjs';

const dir = path.join(srcDir, process.argv[2]);
const { files } = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
let n = 0;
for (const f of files) {
  const text = fs.readFileSync(path.join(dir, f), 'utf8');
  const sf = ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true);
  for (const st of sf.statements) {
    const line = sf.getLineAndCharacterOfPosition(st.getStart(sf)).line + 1;
    const head = st.getText(sf).split('\n')[0].trim().slice(0, 110);
    if (ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) continue;
    if (ts.isVariableStatement(st)) {
      // 初期化の中で、関数の中ではない所に呼び出しがあるか
      let calls = [];
      const v = (x, inFn) => {
        if (ts.isFunctionLike(x)) inFn = true;
        if (!inFn && (ts.isCallExpression(x) || ts.isNewExpression(x))) calls.push(x.expression.getText(sf).slice(0, 50));
        ts.forEachChild(x, c => v(c, inFn));
      };
      v(st, false);
      if (calls.length) { console.log(`宣言+呼び出し ${f}:${line}  ${head}  [${[...new Set(calls)].join(', ')}]`); n++; }
      continue;
    }
    console.log(`文 ${f}:${line}  ${head}`); n++;
  }
}
console.log(n + ' 件');
