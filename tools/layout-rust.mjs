// 【追加 0.14281】rust/kernels/src をフォルダーに分けて改名する (段 1。中身は直さない)。段 2・4 は layout-ts.mjs を呼ぶ。移し方は docs/layout.tsv。
//   node tools/layout-rust.mjs                今の作業ツリーに当てる (git mv・mod の行・crate:: の道筋・ソースの道筋の文字。--stage・--area で絞れる)
//   node tools/layout-rust.mjs --port <枝>    古い置き場で作った枝を、移した後の今の HEAD に載せ直した枝 <枝>-layout を作る
//                                             (--base <移す直前の main> を付ける。枝は先にその上に載せ直しておく)
// 使い方と手順は docs/layout.md。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { moveFiles, renameIds } from './layout-ts.mjs';

const SRC = 'rust/kernels/src';
const PACK = 'src/vendor/kernels/kernels.wasm.b64.txt';
const table = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'layout.tsv');
const FOLDERS = {
  'base': '文字・文字コード・XML・JSON・ファイルの見分けなど、どの形式でも使う道具',
  'codec': '圧縮の展開・チェックサム・暗号',
  'archive': '書庫・ディスクイメージ・複合文書の器',
  'cad': '図面 (形式ごとのフォルダーと、分け合う common)',
  'cad/common': '図面の形式で分け合う所 (形・寸法・注記・描く・測る)',
  'cad/dwg': 'DWG', 'cad/dxf': 'DXF', 'cad/sxf': 'SXF (P21・SFC)', 'cad/jww': 'Jw_cad (JWW・JWS・JWC・JWK)',
  'cad/dcz': 'DynaCAD', 'cad/dwf': 'DWF',
  'office': 'Office の文書・表・図', 'office/common': '図形・グラフ・数式・表示形式・比べ合わせ', 'office/ooxml': 'Office Open XML と 2003 の XML',
  'office/word': 'Word (バイナリ) と RTF', 'office/excel': 'Excel (バイナリ) と Lotus 1-2-3', 'office/odf': 'OpenDocument', 'office/visio': 'Visio',
  'jtd': '一太郎', 'hanako': '花子', 'sanshiro': '三四郎',
  'image': '画像 (TIFF・JPEG・JBIG・メタファイル など)', 'media': '音声・映像', 'book': '電子書籍・DjVu・PDF',
  'mesh': '3D の形', 'mesh/ifc': 'IFC', 'points': '点群', 'points/gs': '3D Gaussian Splatting',
  'geo': '地図・測量・地質', 'geo/landxml': 'LandXML', 'delivery': '電子納品 (目録・簡易整合確認・写真)',
};

const lines = fs.readFileSync(table, 'utf8').split('\n').map((l) => l.split('\t'));
const of = (stage) => lines.filter((l) => l[0] === stage).map((l) => l.slice(1));
const rows = of('1');

// 段ごとに当てる。もう当たっている段は何もしない。only で 1 つの段・区分け (段 2 は src/ の下のフォルダー名) だけにできる
function applyAll(dir, only, area) {
  const done = [];
  const want = (s) => !only || only === s;
  const have = new Set(execFileSync('git', ['ls-files', '-z'], { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 28 }).split('\0'));
  if (want('1') && rows.some(([from]) => have.has(from))) done.push(`段 1: ${apply(dir)} 本`);
  if (want('2')) {
    const n = moveFiles(dir, of('2').filter(([from]) => !area || from.startsWith(`src/${area}/`)));
    if (n) done.push(`段 2: ${n} 本`);
  }
  if (want('4')) {
    const n = moveFiles(dir, of('4'));
    const m = renameIds(dir, of('4id'));
    if (n || m) done.push(`段 4: ${n} 本・名前 ${m} か所`);
  }
  // 表に無いファイルが分けたフォルダーの外に残っていたら知らせる (枝で足したもの)
  const left = execFileSync('git', ['ls-files', 'src/cad-engine', 'src/office-core'], { cwd: dir, encoding: 'utf8' }).split('\n')
    .filter((f) => /^src\/(cad-engine|office-core)\/[^/]+\.ts$/.test(f) && !/\/(index|worker|office-open|dxf)\.ts$/.test(f));
  if (want('2') && !area && left.length) console.log(`表に無いので置き場を変えていない (docs/layout.tsv に段 2 の行を足して流し直せる):\n  ${left.join('\n  ')}`);
  return done;
}

function apply(root) {
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
  const at = (f) => path.join(root, f);
  const tracked = git('ls-files', '-z').split('\0').filter(Boolean);
  const have = new Set(tracked);
  const moves = rows.filter(([from]) => have.has(from));
  const known = new Set([...rows.map((r) => r[0]), ...rows.map((r) => r[1]), `${SRC}/lib.rs`]);
  const unknown = tracked.filter((f) => f.startsWith(`${SRC}/`) && !known.has(f) && !f.endsWith('/mod.rs'));
  if (unknown.length) throw new Error(`docs/layout.tsv に行が無い (行を足す):\n  ${unknown.join('\n  ')}`);
  if (!moves.length) throw new Error('移すファイルが無い (もう当ててある)');
  if (fs.existsSync(at(`${SRC}/base/mod.rs`))) throw new Error('もうフォルダーに分けてある所に古い置き場のファイルがある。先に移した先へ中身を写す');

  // 古い部品の名前 → 新しい道筋 (cad::dwg::ent)。部品の下の部品 (ap202/doc.rs) は親と一緒に動くので除く
  const mods = new Map();
  for (const [from, to] of rows) {
    const m = from.match(new RegExp(`^${SRC}/([a-z0-9_]+)\\.rs$`));
    if (m) mods.set(m[1], to.slice(SRC.length + 1, -3).split('/').join('::'));
  }
  const pathOf = (name) => mods.get(name) ?? name;

  // lib.rs の mod の行を外し、注釈を覚える
  const comments = new Map();
  let lib = fs.readFileSync(at(`${SRC}/lib.rs`), 'utf8');
  const present = new Set();
  lib = lib.replace(/^mod ([a-z0-9_]+);([^\n]*)\n/gm, (all, name, rest) => {
    if (!mods.has(name)) throw new Error(`lib.rs の mod ${name} が docs/layout.tsv に無い`);
    present.add(name);
    comments.set(name, rest);
    return '';
  });
  const tree = new Map();   // フォルダー → Map(子の名前 → 注釈)
  const child = (dir, name, comment) => {
    if (!tree.has(dir)) tree.set(dir, new Map());
    if (!tree.get(dir).has(name)) tree.get(dir).set(name, comment);
  };
  for (const name of present) {
    const parts = mods.get(name).split('::');
    for (let i = 0; i < parts.length - 1; i++) child(parts.slice(0, i).join('/'), parts[i], `   // ${FOLDERS[parts.slice(0, i + 1).join('/')]}`);
    child(parts.slice(0, -1).join('/'), parts.at(-1), comments.get(name));
  }
  const top = [...(tree.get('') ?? [])].map(([n, c]) => `mod ${n};${c}`).join('\n');
  lib = lib.replace(/^(use std::vec::Vec;\n\n)/m, `$1${top}\n`);

  // .rs の中の crate:: の道筋
  const rewriteRust = (s) => {
    const bare = [];
    s = s.replace(/\bcrate::\{/g, 'crate::\0{');
    let out = '';
    let i = 0;
    for (;;) {
      const j = s.indexOf('crate::\0{', i);
      if (j < 0) break;
      const open = j + 'crate::\0'.length;
      let depth = 0, k = open, start = open + 1;
      const items = [];
      for (; k < s.length; k++) {
        if (s[k] === '{') depth++;
        else if (s[k] === '}') { if (--depth === 0) break; }
        else if (s[k] === ',' && depth === 1) { items.push(s.slice(start, k)); start = k + 1; }
      }
      items.push(s.slice(start, k));
      const next = items.map((item) => item.replace(/^(\s*)([a-z0-9_]+)/, (all, sp, name) => {
        if (!mods.has(name)) return all;
        const rest = item.slice(all.length);
        if ((!rest.startsWith('::') || /^::\{[^}]*\bself\b/.test(rest)) && pathOf(name).split('::').at(-1) !== name) bare.push(name);
        return sp + pathOf(name);
      }));
      out += s.slice(i, j) + 'crate::{' + next.join(',') + '}';
      i = k + 1;
    }
    s = out + s.slice(i);
    for (const m of s.matchAll(/^\s*(?:pub(?:\(crate\))? )?use crate::([a-z0-9_]+)(?=\s*;)/gm)) {
      if (mods.has(m[1]) && pathOf(m[1]).split('::').at(-1) !== m[1]) bare.push(m[1]);
    }
    for (const m of s.matchAll(/\buse crate::([a-z0-9_]+)::\{[^}]*\bself\b/g)) {
      if (mods.has(m[1]) && pathOf(m[1]).split('::').at(-1) !== m[1]) bare.push(m[1]);
    }
    s = s.replace(/\bcrate::([a-z0-9_]+)/g, (all, name) => `crate::${pathOf(name)}`);
    // 部品の名前だけを use していた所は、本文の「古い名前::」も新しい名前に
    for (const name of new Set(bare)) s = s.replace(new RegExp(`(?<![A-Za-z0-9_:])${name}::`, 'g'), `${pathOf(name).split('::').at(-1)}::`);
    return s;
  };

  // ソースの道筋を書いた文字 (試験・道具・注釈・文書)。履歴は直さない
  const newPath = new Map(rows);
  const skip = (f) => f.startsWith('docs/changes/') || f === 'docs/releases.txt' || f === 'docs/renames.tsv' || f === 'docs/layout.tsv' ||
    f === 'docs/layout.md' || f.startsWith('src/vendor/') || f === 'tools/layout-rust.mjs';
  for (const f of tracked) {
    if (skip(f) || !/(\.(rs|ts|mts|js|mjs|cjs|md|json|toml|py|html)|^\.gitattributes)$/.test(f)) continue;
    const before = fs.readFileSync(at(f), 'utf8');
    let s = f === `${SRC}/lib.rs` ? lib : before;
    if (f.startsWith(`${SRC}/`)) s = rewriteRust(s);
    s = s.split('\n').map((line) => (line.includes('【') ? line   // 【追加 …】などの履歴の行は古い名前のまま (docs/naming.md)
      : line.replace(/rust\/kernels\/src\/[A-Za-z0-9_./]+?\.(?:rs|txt|bin)\b/g, (p) => newPath.get(p) ?? p))).join('\n');
    if (s !== before) fs.writeFileSync(at(f), s);
  }

  for (const [from, to] of moves) {
    fs.mkdirSync(path.dirname(at(to)), { recursive: true });
    git('mv', from, to);
  }
  for (const [dir, children] of tree) {
    if (!dir) continue;
    const lines = [...children].map(([n, c]) => `pub(crate) mod ${n};${c}`);
    fs.writeFileSync(at(`${SRC}/${dir}/mod.rs`), `//! ${FOLDERS[dir]}\n\n${lines.join('\n')}\n`);
    git('add', `${SRC}/${dir}/mod.rs`);
  }
  git('add', '-u');
  return moves.length;
}

function port(branch, base) {
  const root = process.cwd();
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 }).trim();
  const baseId = git('rev-parse', base);
  if (git('merge-base', base, branch) !== baseId) throw new Error(`${branch} を先に ${base} の上に載せ直す (git rebase ${base} ${branch})`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'layout-'));
  const moved = (rev, parent) => {
    const dir = path.join(tmp, String(Math.random()).slice(2));
    git('worktree', 'add', '-q', '--detach', dir, rev);
    try {
      applyAll(dir);
      const wt = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim();
      wt('checkout', baseId, '--', PACK, 'docs/wasm.txt');   // 部品は載せた後に組み直すので、枝の部品とその大きさ・ハッシュの表は持って行かない
      wt('add', '-u');
      const tree = wt('write-tree');
      return git('commit-tree', tree, '-p', parent, '-m', git('log', '--format=%B', `${baseId}..${branch}`) || branch);
    } finally {
      git('worktree', 'remove', '--force', dir);
    }
  };
  const x = moved(baseId, baseId);
  const y = moved(git('rev-parse', branch), x);
  const name = `${branch.replace(/^origin\//, '')}-layout`;
  git('switch', '-q', '-c', name);
  try {
    git('cherry-pick', y);
  } catch {
    console.error(`衝突した。直して git cherry-pick --continue する (枝 ${name})`);
    process.exit(1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log(`枝 ${name} を作った。部品を組み直す: npm run wasm -- --only kernels`);
}

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1]; };
try {
  if (opt('--port')) {
    if (!opt('--base')) throw new Error('--base <移す直前の main> が要る');
    port(opt('--port'), opt('--base'));
  } else {
    const done = applyAll(process.cwd(), opt('--stage'), opt('--area'));
    if (!done.length) throw new Error('当てるものが無い (もう当ててある)');
    console.log(`${done.join('、')}。部品を組み直す: npm run wasm -- --only kernels`);
  }
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
