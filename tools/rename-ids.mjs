// 【追加 0.1002】名前の整理の段 5 (識別子)。docs/renames.tsv の種類 id の行を、TypeScript の言語サービスの「名前の変更」で当てる。
//   TS_API=<typescript 5 の置き場> node tools/rename-ids.mjs <版>      例: TS_API=/tmp/ts5/node_modules/typescript node tools/rename-ids.mjs 1002
// 文字の置き換え (sed) と違い、同じ名前の別のもの (別のファイルの valueText など) や文字列・注釈は書き換えない。
// id の行の「注」には、その名前を宣言しているファイル (直下からの道筋) を書く。宣言はファイルの一番外側のものだけを探す。
// package.json の typescript (7 以降) は Go で書かれていて、JavaScript から言語サービスを呼べない。そのため 5 系を別に入れて
// TS_API で渡す (npm i --prefix /tmp/ts5 typescript@5)。
// 当てた後は、古い名前が単語として残っている所 (注釈・文字列・履歴の注釈) を一覧に出す。直すかどうかは目で決める。
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { readRenames, HISTORY_LINE } from './rename-lib.mjs';
import { root } from './assemble.mjs';

const ver = (process.argv[2] || '').padStart(4, '0');
if (!/^\d{4}$/.test(ver)) { console.error('usage: TS_API=<typescript 5> node tools/rename-ids.mjs <版>'); process.exit(2); }
const req = createRequire(import.meta.url);
const ts = req(process.env.TS_API || 'typescript');
if (typeof ts.createLanguageService !== 'function') {
  console.error('この typescript には言語サービスがない (7 以降)。npm i --prefix /tmp/ts5 typescript@5 で入れて TS_API=/tmp/ts5/node_modules/typescript を付ける');
  process.exit(2);
}

const rows = readRenames(root, ver).filter(r => r.kind === 'id');
if (!rows.length) { console.error(`対応表に 0.${Number(ver)} の id の行がない`); process.exit(2); }

// 調べる範囲: tsconfig.json の include と、tests/ の .ts
const cfg = ts.getParsedCommandLineOfConfigFile(path.join(root, 'tsconfig.json'), {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: d => { throw new Error(String(d.messageText)); } });
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);   // フォルダーの中のファイルを下まで集める
const files = [...new Set([...cfg.fileNames, ...walk(path.join(root, 'tests')).filter(f => /\.ts$/.test(f) && !/\.d\.ts$/.test(f))].map(f => path.resolve(f)))];
const text = new Map(), version = new Map();
const host = {
  getScriptFileNames: () => files,
  getScriptVersion: f => String(version.get(f) || 0),
  getScriptSnapshot: f => {
    if (!text.has(f)) { if (!fs.existsSync(f)) return undefined; text.set(f, fs.readFileSync(f, 'utf8')); }
    return ts.ScriptSnapshot.fromString(text.get(f));
  },
  getCurrentDirectory: () => root,
  getCompilationSettings: () => ({ ...cfg.options, noEmit: true }),
  getDefaultLibFileName: o => ts.getDefaultLibFilePath(o),
  fileExists: ts.sys.fileExists, readFile: ts.sys.readFile, readDirectory: ts.sys.readDirectory,
  directoryExists: ts.sys.directoryExists, getDirectories: ts.sys.getDirectories,
};
const ls = ts.createLanguageService(host, ts.createDocumentRegistry());

// ファイルの一番外側の宣言 (変数・関数・クラス・型など) の名前の位置 (無ければ -1)
const declPos = (sf, name) => {
  for (const st of sf.statements) {
    if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name) && d.name.text === name) return d.name.getStart(sf);
    } else if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st) || ts.isEnumDeclaration(st)) && st.name && st.name.text === name) {
      return st.name.getStart(sf);
    }
  }
  return -1;
};

const touched = new Set();
let bad = 0;
// 対応表の行ごとに、宣言の位置から言語サービスで名前を変える所を探し、ファイルの中の文字を後ろから書き換える
for (const r of rows) {
  const decl = path.resolve(root, r.note.split(/\s/)[0] || '');
  const sf = ls.getProgram().getSourceFile(decl);
  if (!sf) { console.error(`宣言のファイルが見つからない: ${r.from} → ${r.to} (注 ${JSON.stringify(r.note)})`); bad++; continue; }
  const pos = declPos(sf, r.from);
  if (pos < 0) { console.error(`${path.relative(root, decl)} の一番外側に ${r.from} の宣言がない`); bad++; continue; }
  const info = ls.getRenameInfo(decl, pos, { allowRenameOfImportPath: false });
  if (!info.canRename) { console.error(`${r.from} は名前を変えられない: ${info.localizedErrorMessage}`); bad++; continue; }
  const locs = ls.findRenameLocations(decl, pos, false, false, { providePrefixAndSuffixTextForRename: false }) || [];
  // 短く書いた属性 ({ open }) は、名前だけ替えると属性の名前まで変わる。前置き付きで尋ねると「open: 」が返るので、それだけを使う
  // (import の「as 古い名前」は使わない。読む側の名前も新しくしたいので)
  const keep = new Map();
  for (const l of ls.findRenameLocations(decl, pos, false, false, { providePrefixAndSuffixTextForRename: true }) || [])
    if (/^[A-Za-z_$][\w$]*: $/.test(l.prefixText || '')) keep.set(l.fileName + ':' + l.textSpan.start, l.prefixText);
  for (const l of locs) l.prefixText = keep.get(l.fileName + ':' + l.textSpan.start) || '', l.suffixText = '';
  const byFile = new Map();
  for (const l of locs) { if (!byFile.has(l.fileName)) byFile.set(l.fileName, []); byFile.get(l.fileName).push(l); }
  for (const [f, ls2] of byFile) {
    let s = text.get(f) ?? fs.readFileSync(f, 'utf8');
    for (const l of ls2.sort((a, b) => b.textSpan.start - a.textSpan.start)) {
      const at = s.slice(l.textSpan.start, l.textSpan.start + l.textSpan.length);
      if (at !== r.from) throw new Error(`${f} の ${l.textSpan.start} が ${r.from} でない (${at})`);
      s = s.slice(0, l.textSpan.start) + (l.prefixText || '') + r.to + (l.suffixText || '') + s.slice(l.textSpan.start + l.textSpan.length);
    }
    text.set(f, s); version.set(f, (version.get(f) || 0) + 1); touched.add(f);
  }
  console.log(`${r.from} → ${r.to}: ${locs.length} か所 (${byFile.size} ファイル)`);
}
for (const f of touched) fs.writeFileSync(f, text.get(f));

// 古い名前が単語として残っている所 (同じ名前の別のもの・注釈・文字列)。履歴の注釈の行は数えない
const scan = walk(path.join(root, 'src')).concat(walk(path.join(root, 'tests')), [path.join(root, 'BUILD.md')]).filter(f => /\.(ts|js|mjs|md|html)$/.test(f) && !f.includes(`${path.sep}vendor${path.sep}`));
for (const r of rows) {
  const re = new RegExp('(?<![A-Za-z0-9_$])' + r.from.replaceAll('$', '\\$') + '(?![A-Za-z0-9_$])');
  const left = [];
  for (const f of scan) {
    const lines = fs.readFileSync(f, 'utf8').split('\n');
    lines.forEach((ln, i) => { if (re.test(ln) && !HISTORY_LINE.test(ln)) left.push(`${path.relative(root, f)}:${i + 1}: ${ln.trim().slice(0, 140)}`); });
  }
  if (left.length) { console.log(`残り ${r.from} (${left.length} 行、同じ名前の別のもの・注釈・文字列):`); for (const l of left) console.log('  ' + l); }
}
process.exit(bad ? 1 : 0);
