// 【追加 0.847】レビューの指摘の ID と、変更点 (docs/changes) の照合。取り込み漏れを見つけるため (リファクタリング提案 N1)。
//   node tools/change-ids.mjs            ずれを出す (警告だけ。0 で終わる)
//   node tools/change-ids.mjs --strict   ずれがあれば 1 で終わる
//   node tools/change-ids.mjs --list     レビューごとの ID と、どの版で直したかを全部出す
// release.mjs も版の HTML を出した後に、警告として走らせる。
//
// 何を照合するか (docs/changes/0847.md にも書いた):
//   ・レビューの報告 (../reports の「コードレビュー_Qolédé0NNN_…」) の表の 1 列目の ID (X04・W05 など)。版は名前の Qolédé0NNN。
//   ・変更点の行に「0.NNN の…レビューの X04・X05」のように書いた ID。行に版が無ければ、そのファイルの見出しの行の版を使う。
//   ・同じ版のレビューの ID が 1 つでも変更点に出ていれば「取りかかったレビュー」とみなし、そのレビューで変更点に出ていない ID を出す。
// 除くもの:
//   ・0.600 より前のレビュー (ID の書き方が揃っていない。対応は「対応案」の文書で管理していた)。
//   ・まだ取りかかっていないレビュー (どの ID も変更点に出ていないもの)。分岐で作業中のものは、取り込むまでずれとして出る。それが目的。
//   ・報告の表で「見送り」「対象外」「再現しない」「既報」と書いた行の ID。
//   ・名前に「再確認」「再検証」「既報」が付く報告 (前のレビューの ID を挙げ直したもので、版が違う)。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 照合するレビューの版の下限 (0.600 から)、ID の形 (英大文字 1〜2 字 + 数字 2 桁)、照合しない行の印
const MIN_REVIEW = 600;
const ID = /^[A-Z]{1,2}\d{2}$/;
const SKIP = /見送り|対象外|再現しない|既報/;
const RECHECK = /再確認|再検証|既報/;   // 前のレビューの ID を挙げ直した報告

/** レビューの報告から { 版 → Map(ID → 行) } を作る */
export function reviewIds(files) {
  const out = new Map();
  for (const { name, text } of files) {
    const m = /Qolédé0?(\d{3,5})/.exec(name.normalize('NFC'));
    if (!m || RECHECK.test(name.normalize('NFC'))) continue;
    const ver = Number(m[1]);
    if (ver < MIN_REVIEW) continue;
    for (const line of text.split('\n')) {
      const c = /^\|\s*\*{0,2}([A-Z]{1,2}\d{2})\*{0,2}\s*\|/.exec(line);
      if (!c || SKIP.test(line)) continue;
      if (!out.has(ver)) out.set(ver, new Map());
      out.get(ver).set(c[1], line.trim());
    }
  }
  return out;
}

/** 変更点から { 版 → Map(ID → 変更点の版の一覧) } を作る */
export function changeIds(files) {
  const out = new Map();
  const add = (ver, id, from) => {
    if (!out.has(ver)) out.set(ver, new Map());
    const m = out.get(ver);
    if (!m.has(id)) m.set(id, new Set());
    m.get(id).add(from);
  };
  for (const { name, text } of files) {
    const from = Number(name.replace(/\.md$/, ''))   // 【変更 0.10021】0.10000 から 5 桁;
    const lines = text.split('\n');
    const head = (lines.find(l => /での変更点/.test(l)) || '');
    const versOf = (l) => [...l.matchAll(/0\.(\d{3})(?:〜0\.\d{3})?\s*の[^。、)]*?レビュー/g)].map(x => Number(x[1]));
    const headVers = versOf(head);
    for (const l of lines) {
      const ids = (l.match(/(?<![A-Za-z0-9])[A-Z]{1,2}\d{2}(?![A-Za-z0-9])/g) || []).filter(x => ID.test(x));
      if (!ids.length) continue;
      const vers = versOf(l);
      for (const v of (vers.length ? vers : headVers)) for (const id of ids) add(v, id, from);
    }
  }
  return out;
}

/** 取りかかったレビューで、変更点に出ていない ID */
export function missing(reviews, changes) {
  const out = [];
  for (const [ver, ids] of [...reviews].sort((a, b) => a[0] - b[0])) {
    const done = changes.get(ver);
    if (!done || ![...ids.keys()].some(id => done.has(id))) continue;
    for (const [id, line] of ids) if (!done.has(id)) out.push({ ver, id, line });
  }
  return out;
}

// dir の中の、filter に合う名前のファイルを { name, text } の並びにする (フォルダーが無ければ空)
export function readDir(dir, filter) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(filter).map(name => ({ name, text: fs.readFileSync(path.join(dir, name), 'utf8') }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const reportsDir = path.resolve(root, '..', 'reports');
  const reviews = reviewIds(readDir(reportsDir, n => /^コードレビュー_Qolédé\d+.*\.md$/.test(n.normalize('NFC'))));
  const changes = changeIds(readDir(path.join(root, 'docs', 'changes'), n => /^\d{4,5}\.md$/.test(n)));
  if (!reviews.size) { console.log('レビューの報告が見つかりません (' + reportsDir + ')。照合を飛ばします'); process.exit(0); }
  if (process.argv.includes('--list')) {
    for (const [ver, ids] of [...reviews].sort((a, b) => a[0] - b[0])) {
      const done = changes.get(ver) || new Map();
      console.log('0.' + ver + ' のレビュー: ' + [...ids.keys()].map(id => id + (done.has(id) ? '(' + [...done.get(id)].map(v => '0.' + v).join('・') + ')' : '(未)')).join(' '));
    }
  }
  const miss = missing(reviews, changes);
  if (!miss.length) { console.log('レビューの ID と変更点の照合: ずれはありません'); process.exit(0); }
  console.warn('レビューの ID と変更点の照合: 取りかかったレビューのうち、変更点に出ていない ID が ' + miss.length + ' 件あります (取り込み待ちの分岐か、見送りの書き忘れ)');
  for (const m of miss) console.warn('  0.' + m.ver + ' ' + m.id + '  ' + m.line.slice(0, 100));
  process.exit(process.argv.includes('--strict') ? 1 : 0);
}
