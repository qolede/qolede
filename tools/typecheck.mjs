// 自前のスクリプトを、ページの中と同じ単位 (<script> 1 つ = 1 ファイル) につないで、TypeScript で型を検査する。
// コードは変えない。分けたファイルはそれだけでは JS として完結しないので、つないだものを検査する。
//   node tools/typecheck.mjs            (件数をファイル別・エラーの種類別に出す)
//   node tools/typecheck.mjs --list     (全部のエラーを、src/ の元のファイルと行に直して出す)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { root, srcDir } from './assemble.mjs';

const { files } = JSON.parse(fs.readFileSync(path.join(srcDir, 'manifest.json'), 'utf8'));
const outDir = path.join(root, 'dist', 'typecheck');
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

// 自前のスクリプトの塊 (scripts/ の連続) を 1 ファイルにする。行の対応を覚える。
const units = [];
let cur = null;
for (const f of files) {
  // 【変更 0.3757】TS にした起動画面のスクリプト (scripts/*.ts) は tsconfig.json の検査 (strict) に入れたので、ここではつながない
  if (!f.startsWith('scripts/') || f.endsWith('.ts')) { cur = null; continue; }
  const group = f.split('/')[1].replace(/\.js$/, '');
  if (!cur || cur.group !== group) { cur = { group, parts: [] }; units.push(cur); }
  cur.parts.push(f);
}
// 【追加 0.292】ES モジュールにした所 (index.json の順につなぐもの) も、それぞれ 1 つの単位として検査する
for (const dir of ['app', 'office-core', 'cad-engine']) {
  const idx = path.join(srcDir, dir, 'index.json');
  if (fs.existsSync(idx)) units.push({ group: dir, parts: JSON.parse(fs.readFileSync(idx, 'utf8')).files.map(f => dir + '/' + f) });
}
const lineMap = {};   // 出力ファイル名 → [[開始行, 元のファイル]]
for (const u of units) {
  let text = '', line = 1;
  const map = [];
  for (const f of u.parts) {
    const t = fs.readFileSync(path.join(srcDir, f), 'utf8');
    map.push([line, f]);
    text += t;
    line += t.split('\n').length - 1;
  }
  const name = u.group + '.js';
  fs.writeFileSync(path.join(outDir, name), text);
  lineMap[name] = map;
}
fs.writeFileSync(path.join(outDir, 'tsconfig.json'), JSON.stringify({
  compilerOptions: { allowJs: true, checkJs: true, noEmit: true, target: 'es2024', lib: ['es2024', 'esnext.disposable', 'dom', 'dom.iterable', 'webworker.importscripts'], strict: false, skipLibCheck: true },
  include: ['*.js', '../../types/globals.d.ts'],   // 【変更 0.363】app-version.d.ts は入れない (起動画面のスクリプトの const と重なる。0.3757 でファイルごと無くした)
}, null, 2));

// 【追加 0.860】tsc が動かなかった・ファイルに結び付かないエラー (error TS18003 など) を「0 件」と数えない (0.802 のレビューの D5)。
//   0.859 までは、tsc が失敗して出力に「ファイル名(行,桁): error TS…」の行が無ければ 0 件になり、typescript が入っていなくても
//   「エラー 0 件」・終了コード 0 で通った (verify.mjs も ok と判定した)。
let broken = false;
// tsc が動かなかった・読み取れないエラーがあったら broken にして、出力の頭を出す (counted はファイルに結び付いたエラーの数)
function tscBroken(label, e, counted) {
  const text = ((e && e.stdout) || '') + ((e && e.stderr) || '') || String((e && e.message) || e);
  if (counted > 0 && !/^error TS\d+/m.test(text)) return;   // ふつうの型のエラーで終了コードが 0 でないだけ
  broken = true;
  console.log('!! ' + label + ': tsc が動かなかったか、読み取れないエラーがあります (0 件とは数えません)');
  console.log(text.split('\n').filter(l => l.trim()).slice(0, 12).map(l => '   ' + l.slice(0, 300)).join('\n'));
}
let out = '', fail1 = null;
try { execFileSync(process.execPath, [path.join(root, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', outDir, '--pretty', 'false'], { encoding: 'utf8', maxBuffer: 1 << 28 }); }
catch (e) { out = (e.stdout || '') + (e.stderr || ''); fail1 = e; }

const errs = [];
for (const l of out.split('\n')) {
  const m = /^(?:.*[\\/])?([^\\/(]+\.js)\((\d+),(\d+)\): error (TS\d+): (.*)$/.exec(l);
  if (!m) continue;
  const map = lineMap[m[1]] || [[1, m[1]]];
  let src = map[0];
  for (const e of map) if (e[0] <= +m[2]) src = e;
  errs.push({ file: src[1], line: +m[2] - src[0] + 1, code: m[4], msg: m[5] });
}
if (fail1) tscBroken('組み立てた JS', fail1, errs.length);
if (process.argv.includes('--list')) {
  for (const e of errs) console.log(`src/${e.file}:${e.line} ${e.code} ${e.msg}`);
} else {
  const by = (k) => Object.entries(errs.reduce((a, e) => (a[e[k]] = (a[e[k]] || 0) + 1, a), {})).sort((a, b) => b[1] - a[1]);
  console.log('エラー ' + errs.length + ' 件');
  console.log('-- ファイル別'); for (const [k, v] of by('file')) console.log(String(v).padStart(6) + '  ' + k);
  console.log('-- 種類別 (上位 15)'); for (const [k, v] of by('code').slice(0, 15)) console.log(String(v).padStart(6) + '  ' + k + '  ' + errs.find(e => e.code === k).msg.slice(0, 90));
}

let lines2Failed = false;
// 【追加 0.293】ファイルごとの本当のモジュールになった所 (src/cad-engine など) は、tsconfig.json で検査する
{
  let out2 = '';
  try { execFileSync(process.execPath, [path.join(root, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', path.join(root, 'tsconfig.json'), '--pretty', 'false'], { encoding: 'utf8', maxBuffer: 1 << 28 }); }
  catch (e) { out2 = (e.stdout || '') + (e.stderr || ''); tscBroken('モジュール (tsconfig.json)', e, out2.split('\n').filter(l => / error TS\d+/.test(l)).length); }
  const lines = out2.split('\n').filter(l => / error TS\d+/.test(l));
  lines2Failed = lines.length > 0;
  if (process.argv.includes('--list')) for (const l of lines) console.log(l.replace(/\((\d+),\d+\)/, ':$1'));
  else {
    const byFile = {};
    for (const l of lines) { const f = l.split('(')[0]; byFile[f] = (byFile[f] || 0) + 1; }
    console.log('-- モジュール (tsconfig.json): エラー ' + lines.length + ' 件');
    for (const [k, v] of Object.entries(byFile).sort((a, b) => b[1] - a[1])) console.log(String(v).padStart(6) + '  ' + k);
  }
}

// 【変更 0.1516】0.309〜0.1515 はここで tools/strict-check.mjs (strict-files.json のファイルを --strictNullChecks で検査) も走らせたが、
// 0.373 から tsconfig.json が strictNullChecks を含む strict なので、上のモジュールの検査と同じ tsc をもう 1 回走らせていただけだった
if (lines2Failed) process.exitCode = 1;
if (broken) process.exitCode = 1;
