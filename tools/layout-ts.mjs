// 【追加 0.14291】段 2 (TypeScript のフォルダー分け) と段 4 (ファイル名の尾・Rust の export の頭) を当てる。表は docs/layout.tsv。
// tools/layout-rust.mjs が読み込んで使う (main に当てるときも、他の枝を載せ直すときも)。
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { rewriteImports } from './rename-lib.mjs';

const CODE = /\.(ts|mts|js|mjs|cjs)$/;
const TEXT = /(\.(rs|ts|mts|js|mjs|cjs|json|md|html|css|py|toml)|^\.gitattributes)$/;
const skip = (f) => f.startsWith('docs/changes/') || f === 'docs/releases.txt' || f === 'docs/renames.tsv' || f === 'docs/naming.md' ||
  f.startsWith('docs/layout.') || f.startsWith('src/vendor/') || f === 'package-lock.json' ||
  f.startsWith('tools/layout-') || f.startsWith('tools/rename-') || f === 'tests/unit/rename-tools.test.ts';
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// 行のうち直してよい所に fn を当てる。【追加 …】などの履歴の注釈は古い名前のまま (コードの部分は直す)
export const outsideHistory = (text, fn) => text.split('\n').map((line) => {
  if (!line.includes('【')) return fn(line);
  const m = /(?<![:'"`])\/\/|\/\*|<!--|^\s*\*/.exec(line);
  const at = m ? m.index : line.indexOf('【');
  return fn(line.slice(0, at)) + line.slice(at);
}).join('\n');

const gitIn = (root) => (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });

/** rows = [[古い道筋, 新しい道筋]]。動かすものが無ければ 0 */
export function moveFiles(root, rows) {
  const git = gitIn(root);
  const tracked = git('ls-files', '-z').split('\0').filter(Boolean);
  const have = new Set(tracked);
  const moves = new Map(rows.filter(([from]) => have.has(from)));
  if (!moves.size) return 0;
  for (const to of moves.values()) if (have.has(to)) throw new Error(`行き先が既にある: ${to} (古い置き場にもファイルがある。中身を移した先へ写す)`);

  // 直下からの道筋で書いた文字。1 回で置き換える (新しい道筋の中の古い道筋を 2 度直さないように)
  const strip = (p) => p.replace(/\.ts$/, '');
  const map = new Map();
  for (const [a, b] of moves) {
    map.set(strip(a), strip(b));
    if (a.startsWith('src/')) map.set(strip(a).slice(4), strip(b).slice(4));
  }
  const alt = (keys) => keys.sort((a, b) => b.length - a.length).map(esc).join('|');
  const full = [...map.keys()].filter((k) => k.startsWith('src/'));
  const short = [...map.keys()].filter((k) => !k.startsWith('src/'));
  // src/ を除いた形は、引用符・空白・括弧・../ の後ろだけ (office-core/common/… の中の common/… を拾わないように)
  const re = new RegExp(`(?:(?<![A-Za-z0-9_-])(?:${alt(full)})|(?<=^|['"\`\\s(（、。]|\\.\\./|\\./)(?:${alt(short)}))(?![A-Za-z0-9_/-])`, 'g');

  const out = new Map();
  for (const f of tracked) {
    if (skip(f) || !TEXT.test(f)) continue;
    const before = fs.readFileSync(path.join(root, f), 'utf8');
    let after = CODE.test(f) ? rewriteImports(before, f, moves.get(f) || f, moves, (p) => have.has(p)) : before;
    // import の行はもう直してあるので、道筋の文字の置き換えから外す (相対の道筋を直下からの道筋と取り違えないように)
    after = outsideHistory(after, (s) => (CODE.test(f) && /(\bfrom|\bimport)\s*\(?\s*['"]\.\.?\//.test(s) ? s : s.replace(re, (m) => map.get(m))));
    if (after !== before) out.set(moves.get(f) || f, after);
  }
  for (const [a, b] of moves) {
    fs.mkdirSync(path.dirname(path.join(root, b)), { recursive: true });
    git('mv', a, b);
  }
  for (const [f, text] of out) fs.writeFileSync(path.join(root, f), text);
  git('add', '-u');
  return moves.size;
}

/** rows = [[古い名前, 新しい名前]] を単語として置き換える。直した数を返す */
export function renameIds(root, rows) {
  const git = gitIn(root);
  const map = new Map(rows);
  if (!map.size) return 0;
  const re = new RegExp(`(?<![A-Za-z0-9_$])(?:${[...map.keys()].map(esc).join('|')})(?![A-Za-z0-9_$])`, 'g');
  let n = 0;
  for (const f of git('ls-files', '-z').split('\0').filter(Boolean)) {
    if (skip(f) || !/\.(rs|ts|mjs|js)$/.test(f)) continue;
    const before = fs.readFileSync(path.join(root, f), 'utf8');
    const after = outsideHistory(before, (s) => s.replace(re, (m) => { n++; return map.get(m); }));
    if (after !== before) fs.writeFileSync(path.join(root, f), after);
  }
  git('add', '-u');
  return n;
}
