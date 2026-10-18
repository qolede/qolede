// .ts に変えたあと、「引数が足りない」(TS2554) と言われる呼び出しの相手の関数で、渡されていない後ろの引数に ? を付ける
// (JS ではどの引数も省けたので、その書き方を TypeScript に伝えるだけ。動きは変わらない)。一度だけ使う道具 (0.294)。
//   node tools/ts-fix-optional.mjs src/cad-engine
import fs from 'node:fs';
import path from 'node:path';
import ts from 'ts5';

const dir = path.resolve(process.argv[2]);
const files = fs.readdirSync(dir).filter(f => f.endsWith('.ts')).map(f => path.join(dir, f));
const program = ts.createProgram(files, { noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ['lib.es2023.d.ts', 'lib.dom.d.ts'], strict: false });
const checker = program.getTypeChecker();
const edits = new Map();   // ファイル → Set(位置)  (? を入れる位置 = 引数名の終わり)
for (const d of ts.getPreEmitDiagnostics(program)) {
  if (d.code !== 2554 || !d.file) continue;
  const m = /Expected (\d+) arguments?, but got (\d+)/.exec(ts.flattenDiagnosticMessageText(d.messageText, '\n'));
  if (!m) continue;
  const got = Number(m[2]);
  // エラーの位置を含む呼び出しを探す
  let call = null;
  const find = (n) => { if (d.start >= n.getStart(d.file) && d.start < n.end) { if (ts.isCallExpression(n) || ts.isNewExpression(n)) call = n; ts.forEachChild(n, find); } };
  find(d.file);
  if (!call) continue;
  const sig = checker.getResolvedSignature(call);
  const decl = sig && sig.declaration;
  if (!decl || !decl.parameters) continue;
  const sf = decl.getSourceFile();
  decl.parameters.forEach((p, i) => {
    if (i >= got && !p.initializer && !p.questionToken && !p.dotDotDotToken) {
      if (!edits.has(sf.fileName)) edits.set(sf.fileName, new Set());
      edits.get(sf.fileName).add(p.name.end);
    }
  });
}
for (const [f, set] of edits) {
  let t = fs.readFileSync(f, 'utf8');
  for (const p of [...set].sort((a, b) => b - a)) t = t.slice(0, p) + '?' + t.slice(p);
  fs.writeFileSync(f, t);
  console.log(path.basename(f) + ': ? を ' + set.size + ' か所');
}
