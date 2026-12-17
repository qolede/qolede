// 【追加 0.1250】CSS の入れ子 (C2) をほどいて、0.1249 までの平らな書き方の文字にする (CSS の文字を見る試験のため)。
// src/styles の入れ子は 1 段だけで、外側は #id 1 つ (#settings-pop { .set-note { … } &[hidden] { … } } の形)。
// 中の指定は、& で始まれば #id にそのままつなぎ (&.x → #id.x)、そうでなければ子孫・子 (.x → #id .x、> .x → #id > .x)。
// 中括弧の中の文字 (宣言・注釈) はそのまま残す。@layer・@media などの中の入れ子もほどく。
type Item = string | { pre: string; body: Item[] };

function parse(s: string, i: number, out: Item[]): number {
  let buf = '';
  while (i < s.length) {
    const c = s[i];
    if (c === '/' && s[i + 1] === '*') { const e = s.indexOf('*/', i + 2); const j = e < 0 ? s.length : e + 2; buf += s.slice(i, j); i = j; continue; }
    if (c === '"' || c === "'") { let j = i + 1; while (j < s.length && s[j] !== c) { if (s[j] === '\\') j++; j++; } buf += s.slice(i, j + 1); i = j + 1; continue; }
    if (c === '{') {
      // 前置き (セレクタ・@ 規則) は buf の最後の ; } の後ろ
      const k = Math.max(buf.lastIndexOf(';'), buf.lastIndexOf('}'), lastCommentEnd(buf));
      const pre = buf.slice(k + 1);
      if (k >= 0) out.push(buf.slice(0, k + 1));
      buf = '';
      const body: Item[] = [];
      i = parse(s, i + 1, body);
      out.push({ pre, body });
      continue;
    }
    if (c === '}') { if (buf) out.push(buf); return i + 1; }
    buf += c; i++;
  }
  if (buf) out.push(buf);
  return i;
}
function lastCommentEnd(b: string): number { const e = b.lastIndexOf('*/'); return e < 0 ? -1 : e + 1; }

function splitTop(sel: string): string[] {
  const parts: string[] = []; let d = 0, st = 0;
  for (let i = 0; i < sel.length; i++) {
    const c = sel[i];
    if (c === '(' || c === '[') d++; else if (c === ')' || c === ']') d--;
    else if (c === ',' && d === 0) { parts.push(sel.slice(st, i)); st = i + 1; }
  }
  parts.push(sel.slice(st));
  return parts;
}
function join(parent: string, child: string): string {
  return splitTop(child).map(p => { const t = p.trim(); return t.startsWith('&') ? parent + t.slice(1) : parent + ' ' + t; }).join(', ');
}
function emit(items: Item[]): string {
  let o = '';
  for (const it of items) {
    if (typeof it === 'string') { o += it; continue; }
    const isAt = it.pre.trim().startsWith('@');
    const nested = !isAt && it.body.some(x => typeof x !== 'string');
    if (!nested) { o += it.pre + '{' + emit(it.body) + '}'; continue; }
    const lead = /^\s*/.exec(it.pre)![0];
    const parent = it.pre.trim();
    // 外側の宣言 (と注釈)
    const own = it.body.filter(x => typeof x === 'string').join('');
    const decls = it.body.filter((x, idx) => typeof x === 'string' && idx < it.body.findIndex(y => typeof y !== 'string')).join('');
    if (decls.replace(/\/\*[\s\S]*?\*\//g, '').trim()) o += lead + parent + ' {' + decls.replace(/\s*$/, '') + '\n' + lead.replace(/^\n+/, '') + '}';
    void own;
    let first = true;
    for (const x of it.body) {
      if (typeof x === 'string') { if (!first) o += x.replaceAll('\n  ', '\n'); continue; }
      first = false;
      o += '\n' + lead.replace(/^\n+/, '') + join(parent, x.pre.trim()) + ' {' + emit(x.body).replaceAll('\n  ', '\n') + '}';
    }
  }
  return o;
}
/** CSS の入れ子を平らにした文字 */
export function flattenCss(css: string): string {
  const items: Item[] = [];
  parse(css, 0, items);
  return emit(items);
}
/** 入れ子にした外側の前置き (セレクタ) と、入れ子の深さの最大 (@ 規則は数えない) */
export function nestingOf(css: string): { parents: string[]; depth: number } {
  const items: Item[] = [];
  parse(css, 0, items);
  const parents: string[] = [];
  let depth = 0;
  const walk = (list: Item[], d: number) => {
    for (const it of list) {
      if (typeof it === 'string') continue;
      const isAt = it.pre.trim().startsWith('@');
      const kids = it.body.some(x => typeof x !== 'string');
      if (!isAt && kids) parents.push(it.pre.trim());
      const nd = isAt ? d : d + 1;
      depth = Math.max(depth, nd);
      walk(it.body, nd);
    }
  };
  walk(items, 0);
  return { parents, depth };
}
