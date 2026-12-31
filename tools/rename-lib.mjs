// 【追加 0.997】名前の整理 (docs/naming.md) の道具が使う部品。rename-check.mjs と rename-apply.mjs が読む。
// 対応表 docs/renames.tsv は 1 行に「版 種類 古い 新しい 注」をタブで区切って書く。# で始まる行と空の行は飛ばす。
//   種類 file: ファイルの置き場と名前 (リポジトリの直下からの道筋。例 src/app/formats/geo/geo-overlay.ts)
//   種類 id:   識別子 (関数・クラス・変数などの名前。出力の HTML の中の、単語として出てくる所を置き換えて比べる)
//   種類 text: 出力の HTML に入る注釈の文字 (html/ の注釈の中の古い名前など)
//   種類 move: 中身の移し替え (段 6、0.1007 から)。古い = 移す元のファイル、新しい = 移す先のファイル、注 = 移したものの名前
import fs from 'node:fs';
import path from 'node:path';

// 対応表の種類
export const KINDS = ['file', 'id', 'text', 'move'];

/** 対応表を読む。版は 4 桁の文字 (例 '0998')。形の崩れた行は、何行目かを添えて投げる */
export function parseRenames(text) {
  const rows = [];
  text.split('\n').forEach((line, i) => {
    const t = line.replace(/\r$/, '');
    if (t.trim() === '' || t.startsWith('#')) return;
    const [ver, kind, from, to, note = ''] = t.split('\t');
    if (!/^\d{4}$/.test(ver || '') || !KINDS.includes(kind) || !from || !to || from === to)
      throw new Error(`docs/renames.tsv ${i + 1} 行目の形が違う: ${JSON.stringify(t)}`);
    rows.push({ ver, kind, from, to, note });
  });
  return rows;
}

// docs/renames.tsv を読み、ver の行だけにする (ver が無ければ全部)
export function readRenames(root, ver) {
  const f = path.join(root, 'docs', 'renames.tsv');
  const rows = fs.existsSync(f) ? parseRenames(fs.readFileSync(f, 'utf8')) : [];
  return ver ? rows.filter(r => r.ver === ver) : rows;
}

// 正規表現の特別な文字を逃がす、末尾の拡張子を除く
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const stripExt = (p) => p.replace(/\.(ts|js|mjs|css|html)$/, '');

/**
 * 前の版の出力 (Buffer) を、対応表で新しい名前に置き換える。比べる前に使う。
 * file は「src/古い道筋」(拡張子つき・なし) を、id は単語として出てくる所を、text はそのままの文字を置き換える。
 * 戻り値は置き換えた後の Buffer と、行ごとの置き換えの数 (0 の行は対応表の書き違いの見当になる)
 */
export function normalizeOutput(buf, rows) {
  let s = buf.toString('latin1');   // バイトを 1 文字ずつ持つ (UTF-8 の文字も壊さずに戻せる)
  const counts = [];
  const toLatin1 = (u) => Buffer.from(u, 'utf8').toString('latin1');
  for (const r of rows) {
    if (r.kind === 'move') { counts.push(0); continue; }   // 移し替えは名前の置き換えでは見ない (compareMovedModules)
    let re, to;
    if (r.kind === 'file') {
      re = new RegExp(esc(toLatin1(stripExt(r.from))) + '(?![A-Za-z0-9_-])', 'g');
      to = toLatin1(stripExt(r.to));
    } else if (r.kind === 'id') {
      re = new RegExp('(?<![A-Za-z0-9_$])' + esc(r.from) + '(?![A-Za-z0-9_$])', 'g');
      to = r.to;
    } else {
      re = new RegExp(esc(toLatin1(r.from)), 'g');
      to = toLatin1(r.to);
    }
    let n = 0;
    s = s.replace(re, () => { n++; return to; });
    counts.push(n);
  }
  return { buf: Buffer.from(s, 'latin1'), counts };
}

/** 2 つの Buffer の最初に違う位置 (同じなら -1) */
export function firstDiff(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i;
  return a.length === b.length ? -1 : n;
}

// ---- rename-apply が使う: import の道筋の書き換え ----

// 相対の道筋を書く所 (書き換える対象) を拾う正規表現。どれも 1 番目が前置き、3 番目が道筋
const SPEC_RES = [
  /(\bfrom\s*)(['"])([^'"\n]+)\2/g,                 // import … from '…' / export … from '…'
  /(\bimport\s*)(['"])([^'"\n]+)\2/g,               // import '…'
  /(\bimport\s*\(\s*)(['"])([^'"\n]+)\2/g,          // import('…')
  /(\brequire\s*\(\s*)(['"])([^'"\n]+)\2/g,         // require('…')
  /(\bvi\.(?:mock|importActual)\s*\(\s*)(['"])([^'"\n]+)\2/g,
  /(\bdeclare\s+module\s*)(['"])([^'"\n]+)\2/g,   // 【追加 0.1000】型の書き足し (declare module './docx')
];
// 拡張子を書いていない import の探し方 (Vite と同じ順)
const TRY_EXT = ['', '.ts', '.js', '.mjs', '/index.ts', '/index.js'];

/**
 * 1 つのファイルの中の相対の import を書き換える。
 *   text: 中身 / oldFile・newFile: そのファイルの前と後の道筋 (直下から、/ 区切り)
 *   moves: Map<古い道筋, 新しい道筋> / exists(p): 前の並びにそのファイルがあるか
 * 拡張子を書いていない import は書かないまま、?worker などの後ろはそのまま残す
 */
export function rewriteImports(text, oldFile, newFile, moves, exists) {
  const oldDir = path.posix.dirname(oldFile), newDir = path.posix.dirname(newFile);
  const one = (spec) => {
    if (!spec.startsWith('./') && !spec.startsWith('../')) return spec;
    const q = spec.indexOf('?');
    const bare = q < 0 ? spec : spec.slice(0, q), query = q < 0 ? '' : spec.slice(q);
    const base = path.posix.normalize(path.posix.join(oldDir, bare));
    const ext = TRY_EXT.find(e => exists(base + e));
    if (ext === undefined) return spec;
    const target = base + ext;
    const moved = moves.get(target);
    if (!moved && oldDir === newDir) return spec;
    const nt = moved || target;
    const to = ext === '' ? nt : ext.startsWith('/index') ? path.posix.dirname(nt) : nt.slice(0, nt.length - ext.length);
    let rel = path.posix.relative(newDir, to);
    if (!rel.startsWith('.')) rel = './' + rel;
    return rel + query;
  };
  let out = text;
  for (const re of SPEC_RES) out = out.replace(re, (m, pre, qt, spec) => pre + qt + one(spec) + qt);
  return out;
}

/**
 * 直下からの道筋で書いた文字 (src/app/shell/start.ts・'../../src/app/23-start' など) を新しい道筋にする。
 * 試験が読むソースの名前・BUILD.md などに使う。拡張子は元のまま
 */
export function rewritePathStrings(text, moves) {
  // 【追加 0.998】注釈だけの行で履歴を書いたもの (「0.546 までは app/00-prelude.ts にあった」) は変えない
  if (text.includes('\n')) return text.split('\n').map(l => (/^\s*(\/\/|\/\*|\*|<!--)/.test(l) && HISTORY_LINE.test(l)) ? l : rewritePathStrings(l, moves)).join('\n');
  let out = text;
  for (const [from, to] of moves) {
    const re = new RegExp(esc(stripExt(from)) + '(?![A-Za-z0-9_-])', 'g');
    out = out.replace(re, stripExt(to));
    // src/ を除いた道筋 (試験の許可表の 'shell/start.ts' など) も
    if (from.startsWith('src/') && to.startsWith('src/')) {
      const re2 = new RegExp('(?<![A-Za-z0-9_.-])' + esc(stripExt(from.slice(4))) + '(?![A-Za-z0-9_-])', 'g');
      out = out.replace(re2, stripExt(to.slice(4)));
    }
  }
  return out;
}

// 【追加 0.998】注釈や説明の中の、番号付きの名前だけの記述 (「23-start が渡す」「52-geo-overlay と同じ形」) を新しい名前にする。
// 履歴を書いた行 (「0.443 までは 00-prelude にあった」など) は変えずに残す。
export const HISTORY_LINE = /までは|から分け|から移し|で分けた|を分けた|\b0\.\d{3} は|旧 /;

/**
 * bare: Map<古い名前 (23-start), 新しい名前 (shell/start)>。text を行ごとに見て、履歴の行でなければ置き換える。
 * 戻り値は書き換えた文字と、履歴として残した行の数
 */
export function rewriteBareNames(text, bare) {
  if (!bare.size) return { text, kept: 0 };
  const re = new RegExp('(?<![A-Za-z0-9_./-])(' + [...bare.keys()].sort((a, b) => b.length - a.length).map(esc).join('|') + ')(?![A-Za-z0-9_-])', 'g');
  let kept = 0;
  const out = text.split('\n').map(l => {
    re.lastIndex = 0;
    if (!re.test(l)) return l;
    if (HISTORY_LINE.test(l)) { kept++; return l; }
    return l.replace(re, (m) => bare.get(m));
  });
  return { text: out.join('\n'), kept };
}

/**
 * 【追加 0.1002】識別子の段の比べ方。前と今の出力 (Buffer) を英数字の単語とそれ以外に分け、単語以外はすべて同じで、
 * 違う単語は対応表の id の行の「古い → 新しい」(Vite が付ける $1 などの印は除いて見る) だけであることを確かめる。
 * 同じ名前が 2 か所にあると (valueText など) Vite は片方に $1 を付けるので、名前で置き換えてからでは比べられない。
 * 単語の対応は 1 対 1 でなければならない (前の同じ単語が今の 2 つの単語に分かれたら違うと見る)。
 * 戻り値: { ok, pairs: [[前, 今, 数]], bad: 最初のおかしな所の説明 }
 */
export function compareIdTokens(before, now, idRows) {
  const base = (s) => s.replace(/\$\d+$/, '');
  const olds = new Set(idRows.map(r => r.from));
  const allowed = new Set(idRows.map(r => r.from + '\t' + r.to));
  // 短く書いた属性 ({ open }) は、名前を替えると { open: openOfficeFile } になる (属性の名前は変えない)。比べる前に今の側を元の形に戻す
  const nowText = now.toString('latin1').replace(/(?<![A-Za-z0-9_$.])([A-Za-z_$][A-Za-z0-9_$]*): ([A-Za-z_$][A-Za-z0-9_$]*)(?![A-Za-z0-9_$])/g,
    (m, k, v) => allowed.has(k + '\t' + base(v)) ? k : m);
  const a = before.toString('latin1').split(/([A-Za-z_$][A-Za-z0-9_$]*)/);
  const b = nowText.split(/([A-Za-z_$][A-Za-z0-9_$]*)/);
  if (a.length !== b.length) return { ok: false, pairs: [], bad: `単語の数が違う (前 ${a.length} / 今 ${b.length})` };
  const fwd = new Map(), back = new Map(), n = new Map();
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    const at = `${i} 番目 (前 ${JSON.stringify(a.slice(Math.max(0, i - 6), i + 3).join(''))} / 今 ${JSON.stringify(b.slice(Math.max(0, i - 6), i + 3).join(''))})`;
    if (i % 2 === 0) return { ok: false, pairs: [], bad: '単語でない所が違う: ' + at };
    const x = a[i], y = b[i];
    if (!olds.has(base(x)) || !(base(y) === base(x) || allowed.has(base(x) + '\t' + base(y)))) return { ok: false, pairs: [], bad: `対応表にない名前の違い ${x} → ${y}: ` + at };
    if ((fwd.has(x) && fwd.get(x) !== y) || (back.has(y) && back.get(y) !== x)) return { ok: false, pairs: [], bad: `対応が 1 対 1 でない ${x} → ${y}: ` + at };
    fwd.set(x, y); back.set(y, x); n.set(x, (n.get(x) || 0) + 1);
  }
  return { ok: true, pairs: [...fwd].map(([x, y]) => [x, y, n.get(x)]), bad: '' };
}

/**
 * 【追加 0.1007】中身の移し替えの段の比べ方。出力を「// src/…」の印でモジュールごとに分け、
 *   ・印より前 (HTML・CSS など) はバイト単位で同じ
 *   ・JavaScript の一番外側の宣言 (var・function・class など) を 1 つずつ切り出した集まりが同じ (置き場と並びだけが違う)
 * であることを確かめる。【変更 0.1008】0.1007 は関わらないモジュールをモジュールごとに比べたが、Vite が一部の宣言を印の無い所へ
 * 寄せるため、全体の宣言の集まりで比べるようにした。モジュールの並びが変わったものは一覧に出し、一番外側に宣言でない文 (読み込んだときに動く処理) が
 * あるものは「目で確かめる」に出す (並びが変わると動く順が変わるため)。
 * 戻り値: { ok, bad, reordered: [モジュール], sideEffects: [モジュール] }
 */
export function compareMovedModules(before, now, moveRows) {
  const split = (buf) => {
    const parts = buf.toString('latin1').split(/^(\/\/ (?:src|node_modules)\/[^\n]*)\n/m);
    const m = new Map(), order = [];
    for (let i = 1; i < parts.length; i += 2) { m.set(parts[i], parts[i + 1]); order.push(parts[i]); }
    return { pre: parts[0], m, order };
  };
  const A = split(before), B = split(now);
  if (A.pre !== B.pre) return { ok: false, bad: 'モジュールより前の所 (HTML・CSS など) が違う', reordered: [], sideEffects: [] };
  // 一番外側の宣言 (var・function・class など) ごとに切って、全部の集まりが同じかを見る。Vite (rolldown) は、モジュールの一部の
  // 宣言 (var DB_NAME など) を印の無い所へ寄せることがあり、並びが変わるとそれが前のモジュールの印の下に入る。そのため
  // モジュールごとではなく、全体の宣言の集まりで比べる (0.1008)。移し替えに関わるモジュール (move の行) は報告にだけ使う
  // 【追加 0.1009】Worker は文字列として埋め込まれる (var jsContent = "(function() {…")。その中も同じように宣言ごとに切って比べる
  const cut = (t, ind) => t.split(new RegExp('^(?=' + ind + '(?:var|let|const|function|async function|class) )', 'm'));
  const expand = (c) => {
    const m = /^var ([A-Za-z_$][\w$]*) = ("(?:[^"\\]|\\.)*");\n/.exec(c);
    if (!m || !m[2].startsWith('"(function() {')) return [c];
    let inner;
    try { inner = new Function('return ' + m[2])(); } catch { return [c]; }   // 自分で組み立てた出力の文字列 (\x・字のままのタブなど JSON に無い書き方がある)
    inner = inner.replace(/^\t*\/\/ (?:src|node_modules)\/[^\n]*\n/gm, '');
    const tail = /\}\)\(\);\n?$/.exec(inner);   // 包みの終わりは、最後の宣言に付けない (並びが変わっても同じに見るため)
    if (tail) inner = inner.slice(0, tail.index);
    return ['var ' + m[1] + ' = <Worker>;\n' + c.slice(m[0].length), ...cut(inner, '\\t').map(x => '<Worker ' + m[1] + '>' + x)];
  };
  const chunks = (side) => [...side.m.values()].flatMap(t => cut(t, '')).flatMap(expand).filter(c => c.trim() !== '').sort();
  const ca = chunks(A), cb = chunks(B);
  if (ca.length !== cb.length || ca.some((c, i) => c !== cb[i])) {
    const i = ca.findIndex((c, j) => c !== cb[j]);
    return { ok: false, bad: `一番外側の宣言の集まりが違う (前 ${ca.length} / 今 ${cb.length} 個。前 ${JSON.stringify((ca[i] || '').slice(0, 100))} / 今 ${JSON.stringify((cb[i] || '').slice(0, 100))})`, reordered: [], sideEffects: [] };
  }
  void moveRows;
  const posA = new Map(A.order.map((k, i) => [k, i]));
  const common = B.order.filter(k => posA.has(k));
  // 並びの変わったもの: 今の並びの中で、前の並びで最も長く続く順 (増える列) から外れたもの
  const seq = common.map(k => posA.get(k));
  const tails = [], prev = new Array(seq.length).fill(-1), idx = [];
  seq.forEach((v, i) => {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (tails[mid] < v) lo = mid + 1; else hi = mid; }
    tails[lo] = v; idx[lo] = i; prev[i] = lo > 0 ? idx[lo - 1] : -1;
  });
  const keep = new Set();
  for (let i = idx[tails.length - 1]; i >= 0; i = prev[i]) keep.add(i);
  const reordered = common.filter((k, i) => !keep.has(i));
  const isDecl = (l) => /^(var|let|const|function|async function|class|export|import) |^[}\])]|^\/\/|^\/\*|^\s|^$/.test(l);
  const sideEffects = [...reordered, ...B.order.filter(k => !posA.has(k))].filter(k => (B.m.get(k) || '').split('\n').some(l => !isDecl(l)));
  return { ok: true, bad: '', reordered, sideEffects };
}
